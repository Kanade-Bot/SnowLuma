import { Hono } from 'hono';
import { loadOneBotConfig } from '@snowluma/onebot/config';
import { OneBotManager, type DatabaseMigrationTask } from '@snowluma/onebot/manager';
import type { OneBotInstance } from '@snowluma/onebot/instance';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerMockRoutes } from '../src/mock/routes';
import { MockRuntime } from '../src/mock/runtime';
import type { WebuiSseResponse } from '../src/webui/server';
import { sseResponse } from '../src/webui/sse-response';

/**
 * End-to-end without QQ: the real OneBotManager and OneBotInstance on top of
 * the mock bridge, a real WebSocket client on the OneBot port, and the mock
 * routes as the tester. Everything between — message ids, storage, event
 * conversion, adapters — is the production code path.
 */

interface OneBotResponse<T = Record<string, unknown>> {
    status: 'ok' | 'failed' | 'async';
    retcode: number;
    data: T;
    wording?: string;
    echo?: string;
}

type OneBotEvent = Record<string, unknown> & { post_type: string };

class OneBotClient {
    private readonly pending = new Map<string, (response: OneBotResponse) => void>();
    private readonly events: OneBotEvent[] = [];
    private readonly listeners = new Set<(event: OneBotEvent) => void>();
    private counter = 0;
    readonly closed: Promise<number | undefined>;

    private constructor(private readonly socket: WebSocket) {
        socket.addEventListener('message', (message) => {
            const payload = JSON.parse(String(message.data)) as OneBotResponse & OneBotEvent;

            if (typeof payload.post_type === 'string') {
                this.events.push(payload);

                for (const listener of [...this.listeners]) {
                    listener(payload);
                }

                return;
            }

            const resolve = this.pending.get(String(payload.echo));
            this.pending.delete(String(payload.echo));
            resolve?.(payload as OneBotResponse);
        });
        this.closed = new Promise((resolve) => {
            socket.addEventListener('close', (event) => resolve((event as CloseEvent).code));
        });
    }

    static async connect(url: string): Promise<OneBotClient> {
        const socket = new WebSocket(url);

        await new Promise<void>((resolve, reject) => {
            socket.addEventListener('open', () => resolve(), { once: true });
            socket.addEventListener('error', () => reject(new Error(`cannot connect to ${url}`)), {
                once: true,
            });
        });

        return new OneBotClient(socket);
    }

    call<T = Record<string, unknown>>(
        action: string,
        params: Record<string, unknown> = {},
    ): Promise<OneBotResponse<T>> {
        const echo = `${++this.counter}`;

        return new Promise((resolve, reject) => {
            this.pending.set(echo, resolve as (response: OneBotResponse) => void);
            this.socket.send(JSON.stringify({ action, params, echo }));
            setTimeout(() => {
                if (this.pending.delete(echo)) {
                    reject(new Error(`${action} timed out`));
                }
            }, 10_000).unref?.();
        });
    }

    /** Resolves with the first event (already received or upcoming) that satisfies `match`. */
    async expectEvent(
        match: (event: OneBotEvent) => boolean,
        label: string,
        timeoutMs = 10_000,
    ): Promise<OneBotEvent> {
        const existing = this.events.find(match);

        if (existing) {
            return existing;
        }

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.listeners.delete(listener);
                reject(
                    new Error(
                        `no ${label} event within ${timeoutMs}ms; seen: ${this.events.map((event) => `${event.post_type}/${event.notice_type ?? ''}`).join(', ')}`,
                    ),
                );
            }, timeoutMs);

            const listener = (event: OneBotEvent): void => {
                if (match(event)) {
                    clearTimeout(timer);
                    this.listeners.delete(listener);
                    resolve(event);
                }
            };

            this.listeners.add(listener);
        });
    }

    close(): void {
        this.socket.close();
    }
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as AddressInfo;
            server.close(() => resolve(port));
        });
    });
}

const migrationTask = (): DatabaseMigrationTask => ({
    start: (callbacks) => callbacks.onReady(),
    beginMigration: () => undefined,
    cancel: () => undefined,
});

const BOT = 1234567890;

describe('mock mode end to end', () => {
    let home = '';
    let cwd = '';
    let httpPort = 0;
    let wsPort = 0;
    let rt: MockRuntime;
    let manager: OneBotManager;
    let app: Hono;
    let token = '';
    let client: OneBotClient;
    const debugEvents: OneBotEvent[] = [];

    const post = async (url: string, body?: unknown) => {
        const response = await app.request(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return {
            status: response.status,
            body: (await response.json()) as Record<string, unknown>,
        };
    };

    interface RequestDto {
        flag: string;
        onebotFlag: string;
    }

    const requestOf = (body: Record<string, unknown>) => body.request as RequestDto;

    const messages = async (key: string) =>
        (
            (await (await app.request(`/api/mock/conversations/${key}/messages`)).json()) as {
                entries: Array<Record<string, unknown>>;
            }
        ).entries;

    /**
     * The message and media stores open the same `messages.db` through two
     * connections; when both are brand new, their concurrent first-open can
     * collide on the WAL switch and fail with SQLITE_BUSY regardless of the
     * busy timeout. The production manager retries such a start by itself,
     * so the test does the same (a failed generation surfaces again on
     * dispose, which is why that error is swallowed here).
     */
    async function bootManager(): Promise<OneBotInstance> {
        for (let attempt = 1; ; attempt += 1) {
            manager = new OneBotManager({ createDatabaseMigrationTask: migrationTask });
            manager.bind(rt.sessions);
            const instance = await waitInstance();

            try {
                const result = await instance.waitUntilNetworkReady();
                expect(result.applied).toBe(true);
                return instance;
            } catch (error) {
                if (attempt >= 5 || !/SQLITE_BUSY/.test(String(error))) {
                    throw error;
                }

                await manager.dispose().catch(() => undefined);
                await new Promise((resolve) => setTimeout(resolve, 200));
            }
        }
    }

    async function waitInstance(): Promise<OneBotInstance> {
        for (let attempt = 0; attempt < 200; attempt += 1) {
            const instance = manager.getInstance(String(BOT));

            if (instance) {
                return instance;
            }

            await new Promise((resolve) => setTimeout(resolve, 25));
        }

        throw new Error('OneBot instance did not start');
    }

    beforeAll(async () => {
        cwd = process.cwd();
        home = mkdtempSync(path.join(tmpdir(), 'snowluma-mock-e2e-'));
        process.chdir(home);
        [httpPort, wsPort] = await Promise.all([freePort(), freePort()]);
        vi.stubEnv('SNOWLUMA_ONEBOT_HTTP_PORT', String(httpPort));
        vi.stubEnv('SNOWLUMA_ONEBOT_WS_PORT', String(wsPort));

        rt = MockRuntime.create({ home, mediaBase: `http://127.0.0.1:${httpPort}` });
        app = new Hono();
        registerMockRoutes(app, rt, ((c, start) =>
            sseResponse(c.req.raw.signal, start)) as WebuiSseResponse);

        const instance = await bootManager();
        instance.subscribeDebugEvents((event) => {
            debugEvents.push(event as OneBotEvent);
        });
        token = loadOneBotConfig(String(BOT)).networks.wsServers[0]!.accessToken ?? '';
        client = await OneBotClient.connect(
            `ws://127.0.0.1:${wsPort}/?access_token=${encodeURIComponent(token)}`,
        );
    }, 30_000);

    afterAll(async () => {
        client?.close();
        await manager?.dispose();
        await rt?.dispose();
        vi.unstubAllEnvs();
        process.chdir(cwd);
        rmSync(home, { recursive: true, force: true });
    }, 30_000);

    it('serves the seed through the OneBot actions a bot calls first', async () => {
        const login = await client.call<{ user_id: number; nickname: string }>('get_login_info');
        expect(login).toMatchObject({
            status: 'ok',
            retcode: 0,
            data: { user_id: BOT, nickname: 'MockBot' },
        });

        const friends =
            await client.call<Array<{ user_id: number; nickname: string; remark: string }>>(
                'get_friend_list',
            );
        // OneBot appends the account's own dataline devices after the real roster.
        expect(
            friends.data
                .filter((friend) => friend.user_id < 2_000_000_000)
                .map((friend) => [friend.user_id, friend.nickname]),
        ).toEqual([
            [20001, '夜雨声烦'],
            [20002, '青衫客'],
            [20003, 'Luna'],
        ]);

        const groups =
            await client.call<
                Array<{ group_id: number; group_name: string; member_count: number }>
            >('get_group_list');
        expect(
            groups.data.map((group) => [group.group_id, group.group_name, group.member_count]),
        ).toEqual([
            [30001, '摸鱼研究所', 5],
            [30002, 'Bot 调试群', 3],
        ]);

        const members = await client.call<Array<{ user_id: number; role: string; card: string }>>(
            'get_group_member_list',
            { group_id: 30001 },
        );
        expect(members.data.find((member) => member.user_id === 20002)).toMatchObject({
            nickname: '青衫客',
            role: 'admin',
            card: '',
        });
        const member = await client.call<{ user_id: number; role: string }>(
            'get_group_member_info',
            { group_id: 30001, user_id: 20003 },
        );
        expect(member.data).toMatchObject({ user_id: 20003, role: 'member', card: '月亮' });
        const stranger = await client.call<{ user_id: number; nickname: string }>(
            'get_stranger_info',
            { user_id: 20006 },
        );
        expect(stranger.data).toMatchObject({ user_id: 20006, nickname: '路人甲' });

        const version = await client.call<{ app_name: string; app_version: string }>(
            'get_version_info',
        );
        expect(version.data).toMatchObject({ app_name: 'SnowLuma' });
        const status = await client.call<{ online: boolean; good: boolean }>('get_status');
        expect(status.data).toMatchObject({ online: true, good: true });
    });

    it('fails unimplemented actions with the typed mock error', async () => {
        const feeds = await client.call('get_qzone_feeds', { host_uin: BOT });
        expect(feeds).toMatchObject({ status: 'failed', retcode: 100 });
        expect(feeds.wording).toContain('[MOCK_UNSUPPORTED]');
        expect(feeds.wording).toContain('apis.qzone.');

        const forward = await client.call('send_group_forward_msg', {
            group_id: 30001,
            messages: [],
        });
        expect(forward.status).toBe('failed');
    });

    it('delivers a virtual user message exactly as the chat page shows it', async () => {
        const sent = await post('/api/mock/conversations/g_30001/messages', {
            authorUin: 20001,
            content: [
                { type: 'at', data: { qq: String(BOT) } },
                { type: 'text', data: { text: 'ping' } },
            ],
        });
        expect(sent.status).toBe(201);
        const entry = sent.body.entry as { onebotMessageId: number };

        const event = await client.expectEvent(
            (candidate) =>
                candidate.post_type === 'message' &&
                candidate.message_type === 'group' &&
                candidate.user_id === 20001,
            'group message',
        );
        expect(event).toMatchObject({
            post_type: 'message',
            message_type: 'group',
            sub_type: 'normal',
            self_id: BOT,
            group_id: 30001,
            group_name: '摸鱼研究所',
            user_id: 20001,
            message_id: entry.onebotMessageId,
            sender: { user_id: 20001, nickname: '夜雨声烦', card: '', role: 'owner' },
        });
        expect(event.message).toEqual([
            { type: 'at', data: { qq: String(BOT) } },
            { type: 'text', data: { text: 'ping' } },
        ]);

        const stored = await client.call<{ message_id: number; sender: { role: string } }>(
            'get_msg',
            { message_id: entry.onebotMessageId },
        );
        expect(stored.data).toMatchObject({
            message_id: entry.onebotMessageId,
            sender: { role: 'owner' },
        });
    });

    it('shows the bot\u2019s own group message to both sides under the same message_id', async () => {
        const sent = await client.call<{ message_id: number }>('send_group_msg', {
            group_id: 30001,
            message: [{ type: 'text', data: { text: 'pong' } }],
        });
        expect(sent.status).toBe('ok');

        const latest = (await messages('g_30001')).at(-1) as {
            isBot: boolean;
            onebotMessageId: number;
            elements: unknown[];
        };
        expect(latest).toMatchObject({
            isBot: true,
            onebotMessageId: sent.data.message_id,
            elements: [{ type: 'text', text: 'pong' }],
        });

        // Group sends are reported through the account's own echo, as with QQ's sync.
        const echo = debugEvents.find(
            (event) =>
                event.post_type === 'message_sent' && event.message_id === sent.data.message_id,
        );
        expect(echo).toMatchObject({
            post_type: 'message_sent',
            group_id: 30001,
            user_id: BOT,
            message: [{ type: 'text', data: { text: 'pong' } }],
        });

        const recalled = await client.call('delete_msg', { message_id: sent.data.message_id });
        expect(recalled.status).toBe('ok');
        const notice = await client.expectEvent(
            (candidate) =>
                candidate.post_type === 'notice' && candidate.notice_type === 'group_recall',
            'group recall',
        );
        expect(notice).toMatchObject({
            group_id: 30001,
            operator_id: BOT,
            user_id: BOT,
            message_id: sent.data.message_id,
        });
        expect(((await messages('g_30001')).at(-1) as { kind: string }).kind).toBe('system');
    });

    it('walks the permission path a real QQ would enforce', async () => {
        const denied = await client.call('set_group_ban', {
            group_id: 30001,
            user_id: 20004,
            duration: 60,
        });
        expect(denied).toMatchObject({ status: 'failed', retcode: 100 });
        expect(denied.wording).toContain('权限不足');

        const allowed = await client.call('set_group_ban', {
            group_id: 30002,
            user_id: 20005,
            duration: 60,
        });
        expect(allowed.status).toBe('ok');
        const ban = await client.expectEvent(
            (candidate) =>
                candidate.post_type === 'notice' && candidate.notice_type === 'group_ban',
            'group ban',
        );
        expect(ban).toMatchObject({
            group_id: 30002,
            operator_id: BOT,
            user_id: 20005,
            duration: 60,
        });

        const kicked = await client.call('set_group_kick', {
            group_id: 30002,
            user_id: 20005,
            reject_add_request: false,
        });
        expect(kicked.status).toBe('ok');
        const decrease = await client.expectEvent(
            (candidate) =>
                candidate.post_type === 'notice' && candidate.notice_type === 'group_decrease',
            'group decrease',
        );
        expect(decrease).toMatchObject({
            group_id: 30002,
            operator_id: BOT,
            user_id: 20005,
            sub_type: 'kick',
        });
        expect(rt.world.member(30002, 20005)).toBeUndefined();
    });

    it('closes the request loop through the bot', async () => {
        const requested = await post('/api/mock/requests', {
            type: 'friend',
            fromUin: 20006,
            comment: 'be friends',
        });
        expect(requested.status).toBe(201);
        const request = await client.expectEvent(
            (candidate) => candidate.post_type === 'request',
            'friend request',
        );
        expect(request).toMatchObject({
            request_type: 'friend',
            user_id: 20006,
            comment: 'be friends',
            flag: requestOf(requested.body).flag,
        });

        const approved = await client.call('set_friend_add_request', {
            flag: requestOf(requested.body).flag,
            approve: true,
        });
        expect(approved.status).toBe('ok');
        const added = await client.expectEvent(
            (candidate) =>
                candidate.post_type === 'notice' && candidate.notice_type === 'friend_add',
            'friend add',
        );
        expect(added).toMatchObject({ user_id: 20006 });
        expect(rt.world.user(20006)?.isFriend).toBe(true);

        await post('/api/mock/groups', { groupId: 30003, name: 'new gang', ownerUin: 20002 });
        expect(
            (
                await post('/api/mock/requests', {
                    type: 'invite',
                    fromUin: 20002,
                    groupId: 30001,
                    comment: 'join us',
                })
            ).status,
        ).toBe(400);
        const invite = await post('/api/mock/requests', {
            type: 'invite',
            fromUin: 20002,
            groupId: 30003,
            comment: 'join us',
        });
        const inviteEvent = await client.expectEvent(
            (candidate) => candidate.post_type === 'request' && candidate.request_type === 'group',
            'group invite',
        );
        expect(inviteEvent).toMatchObject({
            sub_type: 'invite',
            group_id: 30003,
            user_id: 20002,
            flag: requestOf(invite.body).onebotFlag,
        });

        const joined = await client.call('set_group_add_request', {
            flag: requestOf(invite.body).onebotFlag,
            sub_type: 'invite',
            approve: true,
        });
        expect(joined.status).toBe('ok');
        expect(rt.world.request(requestOf(invite.body).flag as string)?.status).toBe('approved');
        expect(rt.world.member(30003, BOT)).toBeDefined();

        const apply = await post('/api/mock/requests', {
            type: 'add',
            fromUin: 20006,
            groupId: 30002,
            comment: 'let me in',
        });
        const applied = await client.call('set_group_add_request', {
            flag: requestOf(apply.body).onebotFlag,
            sub_type: 'add',
            approve: true,
        });
        expect(applied.status).toBe('ok');
        expect(rt.world.member(30002, 20006)).toBeDefined();
    });

    it('runs private chats and tester-side notices through the same pipeline', async () => {
        await post('/api/mock/conversations/u_20002/messages', {
            authorUin: 20002,
            content: 'psst',
        });
        const incoming = await client.expectEvent(
            (candidate) =>
                candidate.post_type === 'message' &&
                candidate.message_type === 'private' &&
                candidate.user_id === 20002,
            'private message',
        );
        expect(incoming).toMatchObject({
            sub_type: 'friend',
            user_id: 20002,
            message: [{ type: 'text', data: { text: 'psst' } }],
        });

        const outgoing = await client.call<{ message_id: number }>('send_private_msg', {
            user_id: 20002,
            message: [{ type: 'text', data: { text: 'yes?' } }],
        });
        expect(outgoing.status).toBe('ok');
        expect(rt.world.findPrivateMessage(20002, 'private', { authorUin: BOT })).toBeDefined();
        await client.call('delete_msg', { message_id: outgoing.data.message_id });
        const recall = await client.expectEvent(
            (candidate) =>
                candidate.post_type === 'notice' && candidate.notice_type === 'friend_recall',
            'friend recall',
        );
        expect(recall).toMatchObject({ user_id: 20002 });

        await post('/api/mock/events/poke', { conversationKey: 'u_20001', fromUin: 20001 });
        const poke = await client.expectEvent(
            (candidate) => candidate.post_type === 'notice' && candidate.sub_type === 'poke',
            'poke',
        );
        expect(poke).toMatchObject({
            notice_type: 'notify',
            sub_type: 'poke',
            user_id: 20001,
            target_id: BOT,
        });
    });

    it('injects faults below OneBot and takes the bot offline and back', async () => {
        expect((await post('/api/mock/faults/send-fail-once/trigger')).status).toBe(200);
        const failed = await client.call('send_group_msg', { group_id: 30001, message: 'x' });
        expect(failed).toMatchObject({ status: 'failed', retcode: 100 });
        expect(failed.wording).toContain('[MOCK_FAULT:send-fail-once]');
        expect(
            (await client.call('send_group_msg', { group_id: 30001, message: 'y' })).status,
        ).toBe('ok');

        await post('/api/mock/events/session', { online: false });
        expect(await client.closed).toBeDefined();
        expect(rt.online).toBe(false);
        await post('/api/mock/conversations/u_20001/messages', {
            authorUin: 20001,
            content: 'while you were away',
        });
        expect(
            rt.world.messages.some(
                (message) => message.peerUin === 20001 && message.elements[0]?.type === 'text',
            ),
        ).toBe(true);

        await post('/api/mock/events/session', { online: true });
        const instance = await waitInstance();
        expect((await instance.waitUntilNetworkReady()).applied).toBe(true);
        client = await OneBotClient.connect(
            `ws://127.0.0.1:${wsPort}/?access_token=${encodeURIComponent(token)}`,
        );
        const login = await client.call<{ user_id: number }>('get_login_info');
        expect(login.data.user_id).toBe(BOT);
    });
});
