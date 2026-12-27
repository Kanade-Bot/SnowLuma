import { Hono } from 'hono';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { QQEventVariant } from '@snowluma/protocol/events';
import type { MockStreamFrame } from '../src/mock/dto';
import type { MockFaultRule } from '../src/mock/faults';
import { registerMockRoutes } from '../src/mock/routes';
import { MockRuntime } from '../src/mock/runtime';
import { MockWorld } from '../src/mock/world/world';
import type { WebuiSseResponse } from '../src/webui/server';
import { sseResponse } from '../src/webui/sse-response';

let home = '';
let rt: MockRuntime;
let app: Hono;
let events: QQEventVariant[];

const sse: WebuiSseResponse = (c, start) => sseResponse(c.req.raw.signal, start);

async function json<T = any>(method: string, url: string, body?: unknown, init?: RequestInit) {
    const response = await app.request(url, {
        method,
        ...(body !== undefined
            ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
            : {}),
        ...init,
    });
    return { status: response.status, body: (await response.json()) as T };
}

beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), 'snowluma-mock-routes-'));
    rt = MockRuntime.create({ home, mediaBase: 'http://127.0.0.1:5099' });
    app = new Hono();
    registerMockRoutes(app, rt, sse);
    events = [];
    rt.bridge.events.onAny((event) => {
        events.push(event);
    });
});

afterEach(async () => {
    await rt.dispose();
    rmSync(home, { recursive: true, force: true });
});

const kinds = () => events.map((event) => event.kind);
const faultJson = (method: string, url: string, body?: unknown) =>
    json<{ rules: MockFaultRule[] }>(method, url, body);

describe('mock status and world routes', () => {
    it('reports the runtime mode and seed counts', async () => {
        const status = await json('GET', '/api/mock/status');

        expect(status.status).toBe(200);
        expect(status.body).toEqual({
            mode: 'mock',
            bot: { uin: 1234567890, nickname: 'MockBot' },
            online: true,
            mediaBase: 'http://127.0.0.1:5099',
            worldVersion: expect.any(Number),
            counts: { users: 7, friends: 3, groups: 2, messages: 3, pendingRequests: 0 },
            activeFaults: 0,
        });
        const world = await json('GET', '/api/mock/world');
        expect(world.body.users).toHaveLength(7);
        expect(
            (world.body.groups as Array<{ groupId: number }>).map((group) => group.groupId),
        ).toEqual([30001, 30002]);
    });

    it('exports, imports and resets the world, refusing a different bot account', async () => {
        await json('POST', '/api/mock/users', { uin: 21001, nickname: 'temp' });
        const exported = (await json<Record<string, unknown>>('GET', '/api/mock/world/export'))
            .body;
        expect(exported.users).toHaveLength(8);

        const reset = await json('POST', '/api/mock/world/reset');
        expect(reset.body).toMatchObject({ success: true });
        expect(rt.world.users).toHaveLength(7);

        const imported = await json('POST', '/api/mock/world/import', exported);
        expect(imported.status).toBe(200);
        expect(rt.world.user(21001)?.nickname).toBe('temp');

        const foreign = await json(
            'POST',
            '/api/mock/world/import',
            MockWorld.seed({ botUin: 1234567891 }).export(),
        );
        expect(foreign.status).toBe(400);
        expect(foreign.body.message).toContain('不一致');
        const broken = await json('POST', '/api/mock/world/import', { format: 99 });
        expect(broken.status).toBe(400);
        expect(broken.body).toEqual({ success: false, message: expect.stringContaining('format') });
    });

    it('round-trips the session state the way a vanished QQ process would', async () => {
        const offline = await json('POST', '/api/mock/events/session', { online: false });
        expect(offline.body).toMatchObject({ success: true, online: false, changed: true });
        expect(rt.online).toBe(false);
        expect(
            (await json('POST', '/api/mock/events/session', { online: false })).body.changed,
        ).toBe(false);
        expect((await json('POST', '/api/mock/events/session', {})).status).toBe(400);
        expect(
            (await json('POST', '/api/mock/events/session', { online: true })).body,
        ).toMatchObject({ online: true });
        expect(rt.online).toBe(true);
    });
});

describe('mock user, friend and group routes', () => {
    it('creates, edits and deletes users with validation', async () => {
        const created = await json('POST', '/api/mock/users', {
            uin: 21001,
            nickname: ' 新人 ',
            remark: 'pal',
            sex: 'female',
        });
        expect(created.status).toBe(201);
        expect(created.body.user).toMatchObject({
            uin: 21001,
            nickname: '新人',
            remark: 'pal',
            sex: 'female',
            isBot: false,
        });

        const duplicate = await json('POST', '/api/mock/users', { uin: 21001, nickname: 'dup' });
        expect(duplicate.status).toBe(400);
        expect(duplicate.body.success).toBe(false);
        expect((await json('POST', '/api/mock/users', { uin: 12, nickname: 'x' })).status).toBe(
            400,
        );
        expect((await json('POST', '/api/mock/users', { uin: 21002 })).status).toBe(400);
        expect(
            (
                await app.request('/api/mock/users', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '[]',
                })
            ).status,
        ).toBe(400);
        expect(
            (
                await app.request('/api/mock/users', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{broken',
                })
            ).status,
        ).toBe(400);

        const patched = await json('PATCH', '/api/mock/users/21001', {
            nickname: 'renamed',
            isFriend: true,
        });
        expect(patched.body.user).toMatchObject({ nickname: 'renamed', isFriend: true });
        expect(rt.bridge.identity.findFriend(21001)?.nickname).toBe('renamed');
        expect(rt.conversations().some((conversation) => conversation.key === 'u_21001')).toBe(
            true,
        );

        expect((await json('DELETE', '/api/mock/users/1234567890')).status).toBe(400);
        expect((await json('DELETE', '/api/mock/users/21001')).body).toEqual({ success: true });
        expect(rt.world.user(21001)).toBeUndefined();
        expect((await json('PATCH', '/api/mock/users/21001', { nickname: 'x' })).status).toBe(404);
    });

    it('generates users deterministically and toggles friendship', async () => {
        const generated = await json('POST', '/api/mock/users/generate', {
            count: 5,
            seed: 'route',
        });
        expect(generated.status).toBe(200);
        expect(generated.body.users).toHaveLength(5);
        expect(
            (await json('POST', '/api/mock/users/generate', { count: -1, seed: 'route' })).status,
        ).toBe(400);

        expect((await json('POST', '/api/mock/friends/20006')).body.user.isFriend).toBe(true);
        expect((await json('DELETE', '/api/mock/friends/20006')).body.user.isFriend).toBe(false);
        expect((await json('POST', '/api/mock/friends/1234567890')).status).toBe(400);
    });

    it('manages groups and members through world state and QQ events', async () => {
        const created = await json('POST', '/api/mock/groups', {
            groupId: 30003,
            name: 'new',
            ownerUin: 20001,
        });
        expect(created.status).toBe(201);
        expect(created.body.group).toMatchObject({
            groupId: 30003,
            ownerUin: 20001,
            members: [expect.objectContaining({ uin: 20001, role: 'owner' })],
        });

        const joined = await json('POST', '/api/mock/groups/30003/members', {
            uin: 20006,
            operatorUin: 20001,
            joinType: 'invite',
        });
        expect(joined.status).toBe(201);
        expect(events.pop()).toMatchObject({
            kind: 'group_member_join',
            groupId: 30003,
            userUin: 20006,
            operatorUin: 20001,
            invitorUin: 20001,
            joinType: 'invite',
        });

        const invitedBot = await json('POST', '/api/mock/groups/30003/members', {
            uin: rt.world.botUin,
        });
        expect(invitedBot.status).toBe(201);
        expect(events.pop()).toMatchObject({
            kind: 'group_member_join',
            userUin: rt.world.botUin,
            joinType: 'approve',
        });

        const patched = await json('PATCH', '/api/mock/groups/30003/members/20006', {
            card: 'pal',
            title: 'boss',
            role: 'admin',
            operatorUin: 20001,
        });
        expect(
            patched.body.group.members.find((member: { uin: number }) => member.uin === 20006),
        ).toMatchObject({ card: 'pal', title: 'boss', role: 'admin' });
        expect(new Set(kinds())).toEqual(
            new Set(['group_card_change', 'group_title_change', 'group_admin']),
        );

        const muted = await json('PATCH', '/api/mock/groups/30003/members/20006', {
            shutUpUntil: Math.floor(Date.now() / 1000) + 30,
            operatorUin: 20001,
        });
        expect(
            muted.body.group.members.find((member: { uin: number }) => member.uin === 20006).muted,
        ).toBe(true);
        expect(events.pop()).toMatchObject({
            kind: 'group_mute',
            groupId: 30003,
            userUin: 20006,
            operatorUin: 20001,
        });

        events.length = 0;
        const renamed = await json('PATCH', '/api/mock/groups/30003', {
            name: 'renamed',
            allMutedUntil: 0xffffffff,
            operatorUin: 20001,
        });
        expect(renamed.body.group).toMatchObject({ name: 'renamed', allMuted: true });
        expect(new Set(kinds())).toEqual(new Set(['group_mute', 'group_name_change']));

        const kicked = await json(
            'DELETE',
            '/api/mock/groups/30003/members/20006?leaveType=kick&operatorUin=20001',
        );
        expect(kicked.body).toEqual({ success: true });
        expect(events.pop()).toMatchObject({
            kind: 'group_member_leave',
            groupId: 30003,
            userUin: 20006,
            operatorUin: 20001,
            leaveType: 'kick',
        });
        expect((await json('DELETE', '/api/mock/groups/30003/members/99999')).status).toBe(404);

        expect((await json('DELETE', '/api/mock/groups/30003')).status).toBe(200);
        expect(rt.world.group(30003)).toBeUndefined();
        expect(events.at(-1)).toMatchObject({ kind: 'group_member_leave', leaveType: 'disband' });
        expect(
            (
                await json('POST', '/api/mock/groups', {
                    groupId: 30001,
                    name: 'dup',
                    ownerUin: 20001,
                })
            ).status,
        ).toBe(400);
    });
});

describe('mock conversation routes', () => {
    it('lists conversations with unread counts that reading clears', async () => {
        const list = await json('GET', '/api/mock/conversations');
        expect(
            list.body.conversations.map((conversation: { key: string }) => conversation.key),
        ).toEqual(['u_20001', 'g_30002', 'g_30001', 'u_20002', 'u_20003']);
        expect(list.body.conversations[0]).toMatchObject({
            title: '夜雨声烦',
            unread: 1,
            messageCount: 1,
            lastPreview: expect.stringContaining('测试用户'),
        });

        expect((await json('POST', '/api/mock/conversations/u_20001/read')).body).toEqual({
            success: true,
            unread: 0,
        });
        expect((await json('GET', '/api/mock/conversations')).body.conversations[0].unread).toBe(0);
    });

    it('pages through a conversation and marks it read', async () => {
        const page = await json('GET', '/api/mock/conversations/g_30001/messages?limit=1');
        expect(page.status).toBe(200);
        expect(page.body.entries).toHaveLength(1);
        expect(page.body.entries[0]).toMatchObject({
            kind: 'message',
            id: 'm1',
            onebotMessageId: expect.any(Number),
            conversationKey: 'g_30001',
            author: { nickname: '夜雨声烦', card: '', role: 'owner' },
        });
        expect(page.body.hasMore).toBe(false);
        expect(rt.unreadCount('g_30001')).toBe(0);
        expect((await json('GET', '/api/mock/conversations/nope/messages')).status).toBe(404);
    });

    it('sends as a virtual user and delivers the matching QQ event', async () => {
        const sent = await json('POST', '/api/mock/conversations/g_30001/messages', {
            authorUin: 20001,
            content: [
                { type: 'at', data: { qq: String(rt.world.botUin) } },
                { type: 'text', data: { text: 'ping' } },
            ],
            replyTo: 'm1',
            senderRole: 'admin',
        });
        expect(sent.status).toBe(201);
        expect(sent.body.entry).toMatchObject({
            kind: 'message',
            authorUin: 20001,
            isBot: false,
            msgSeq: 2,
            author: { role: 'owner' },
        });
        expect(sent.body.entry.elements).toEqual([
            {
                type: 'reply',
                replySeq: 1,
                replyMessageId: expect.any(Number),
                replySenderUin: 20001,
                replyTime: expect.any(Number),
                replyRandom: 0x5a5a_0001,
            },
            { type: 'at', targetUin: rt.world.botUin, uid: 'mock_u_1234567890', text: '@MockBot ' },
            { type: 'text', text: 'ping' },
        ]);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            kind: 'group_message',
            senderUin: 20001,
            senderRole: 'admin',
            senderCard: '',
            msgSeq: 2,
            groupId: 30001,
        });
        const quoted = (await json('GET', '/api/mock/conversations/g_30001/messages')).body
            .entries[0];
        expect(sent.body.entry.elements[0].replyMessageId).toBe(quoted.onebotMessageId);
    });

    it('accepts CQ strings and plain text, and rejects what QQ would not deliver', async () => {
        const cq = await json('POST', '/api/mock/conversations/u_20002/messages', {
            authorUin: 20002,
            content: '[CQ:face,id=14]hi[CQ:image,file=https://example.com/a.png]',
        });
        expect(cq.status).toBe(201);
        expect(cq.body.entry.elements).toEqual([
            { type: 'face', faceId: 14 },
            { type: 'text', text: 'hi' },
            { type: 'image', imageUrl: 'https://example.com/a.png', subType: 0 },
        ]);
        expect(events.pop()).toMatchObject({
            kind: 'friend_message',
            senderUin: 20002,
            peerUin: 20002,
            selfUin: rt.world.botUin,
            ntMsgSeq: 1,
            clientSeq: 1,
        });

        const literal = await json('POST', '/api/mock/conversations/u_20002/messages', {
            authorUin: 20002,
            content: '[CQ:face,id=14]',
            autoEscape: true,
        });
        expect(literal.body.entry.elements).toEqual([{ type: 'text', text: '[CQ:face,id=14]' }]);

        expect(
            (
                await json('POST', '/api/mock/conversations/g_30001/messages', {
                    authorUin: rt.world.botUin,
                    content: 'x',
                })
            ).status,
        ).toBe(400);
        expect(
            (
                await json('POST', '/api/mock/conversations/g_30001/messages', {
                    authorUin: 20001,
                    content: '',
                })
            ).status,
        ).toBe(400);
        expect(
            (
                await json('POST', '/api/mock/conversations/g_30001/messages', {
                    authorUin: 20001,
                    content: [{ type: 'node', data: {} }],
                })
            ).status,
        ).toBe(400);
        expect(
            (
                await json('POST', '/api/mock/conversations/g_30001/messages', {
                    authorUin: 20001,
                    content: 'x',
                    replyTo: 'm404',
                })
            ).status,
        ).toBe(404);
        expect(
            (
                await json('POST', '/api/mock/conversations/g_30001/messages', {
                    authorUin: 20001,
                    content: [{ type: 'at', data: { qq: '99999' } }],
                })
            ).status,
        ).toBe(400);
    });

    it('recalls, reacts and sets essence on stored messages', async () => {
        expect(
            (await json('POST', '/api/mock/messages/m1/recall', { operatorUin: 20002 })).status,
        ).toBe(403);
        expect(
            (await json('POST', '/api/mock/messages/m1/recall', { operatorUin: 20003 })).status,
        ).toBe(403);
        const recalled = await json('POST', '/api/mock/messages/m1/recall', { operatorUin: 20001 });
        expect(recalled.status).toBe(200);
        expect(recalled.body.entry).toMatchObject({ recalled: true, recalledBy: 20001 });
        expect(events.pop()).toMatchObject({
            kind: 'group_recall',
            groupId: 30001,
            operatorUin: 20001,
            authorUin: 20001,
            msgSeq: 1,
        });
        expect((await json('POST', '/api/mock/messages/m1/recall')).status).toBe(400);

        const reacted = await json('POST', '/api/mock/messages/m2/react', {
            uin: 20001,
            emojiId: '128',
        });
        expect(reacted.body.entry.reactions).toEqual([{ emojiId: '128', uins: [20001] }]);
        expect(events.pop()).toMatchObject({
            kind: 'group_msg_emoji_like',
            operatorUin: 20001,
            emojiId: '128',
            isAdd: true,
        });
        expect(
            (await json('POST', '/api/mock/messages/m3/react', { uin: 20001, emojiId: '128' }))
                .status,
        ).toBe(400);

        const essence = await json('POST', '/api/mock/messages/m2/essence', {
            operatorUin: rt.world.botUin,
        });
        expect(essence.body.entry).toMatchObject({ essence: true, essenceBy: rt.world.botUin });
        expect(events.pop()).toMatchObject({
            kind: 'group_essence',
            senderUin: 20005,
            operatorUin: rt.world.botUin,
            msgSeq: 1,
        });
        expect((await json('POST', '/api/mock/messages/m99/recall')).status).toBe(404);
    });

    it('clears one conversation', async () => {
        expect((await json('DELETE', '/api/mock/conversations/g_30001/messages')).body).toEqual({
            success: true,
            removed: 1,
        });
        expect(rt.world.messages.map((message) => message.id)).toEqual(['m2', 'm3']);
    });
});

describe('mock event and request routes', () => {
    it('emits stand-alone notices', async () => {
        expect(
            (
                await json('POST', '/api/mock/events/poke', {
                    conversationKey: 'g_30001',
                    fromUin: 20002,
                    targetUin: rt.world.botUin,
                })
            ).status,
        ).toBe(200);
        expect(events.pop()).toMatchObject({
            kind: 'group_poke',
            groupId: 30001,
            userUin: 20002,
            targetUin: rt.world.botUin,
        });
        await json('POST', '/api/mock/events/poke', { conversationKey: 'u_20001', fromUin: 20001 });
        expect(events.pop()).toMatchObject({
            kind: 'friend_poke',
            peerUin: 20001,
            senderUin: 20001,
        });
        await json('POST', '/api/mock/events/input-status', { peerUin: 20001, eventType: 1 });
        expect(events.pop()).toMatchObject({
            kind: 'friend_input_status',
            userUin: 20001,
            eventType: 1,
        });
        await json('POST', '/api/mock/events/profile-like', { fromUin: 20002, times: 5 });
        expect(events.pop()).toMatchObject({
            kind: 'friend_profile_like',
            operatorUin: 20002,
            times: 5,
        });
        await json('POST', '/api/mock/events/bot-offline', { tag: 'MOCK', message: 'forced' });
        expect(events.pop()).toMatchObject({ kind: 'bot_offline', tag: 'MOCK', message: 'forced' });
        expect(
            (await json('POST', '/api/mock/events/profile-like', { fromUin: 20002, times: 99 }))
                .status,
        ).toBe(400);
    });

    it('drives the request loop from the tester side', async () => {
        const friend = await json('POST', '/api/mock/requests', {
            type: 'friend',
            fromUin: 20006,
            comment: 'add me',
        });
        expect(friend.status).toBe(201);
        expect(friend.body.request).toMatchObject({
            flag: 'mock-req-1',
            onebotFlag: 'mock-req-1',
            status: 'pending',
        });
        expect(events.pop()).toMatchObject({
            kind: 'friend_request',
            fromUin: 20006,
            flag: 'mock-req-1',
            message: 'add me',
        });

        await json('POST', '/api/mock/groups', {
            groupId: 30003,
            name: 'elsewhere',
            ownerUin: 20001,
        });
        expect(
            (
                await json('POST', '/api/mock/requests', {
                    type: 'invite',
                    fromUin: 20001,
                    groupId: 30001,
                    comment: 'already here',
                })
            ).status,
        ).toBe(400);
        const invite = await json('POST', '/api/mock/requests', {
            type: 'invite',
            fromUin: 20001,
            groupId: 30003,
            comment: 'come',
        });
        expect(invite.body.request).toMatchObject({
            type: 'group_invite',
            onebotFlag: 'slreq:1:2:30003:2:0',
        });
        expect(events.pop()).toMatchObject({
            kind: 'group_invite',
            subType: 'invite',
            flag: 'slreq:1:2:30003:2:0',
            invitedUin: rt.world.botUin,
        });

        await json('POST', '/api/mock/requests', {
            type: 'add',
            fromUin: 20006,
            groupId: 30002,
        });
        expect(events.pop()).toMatchObject({
            kind: 'group_invite',
            subType: 'add',
            flag: 'slreq:1:3:30002:1:0',
        });

        expect(
            (await json('POST', '/api/mock/requests', { type: 'other', fromUin: 20006 })).status,
        ).toBe(400);
        const approved = await json('POST', '/api/mock/requests/mock-req-3/resolve', {
            approve: true,
        });
        expect(approved.body).toEqual({ success: true });
        expect(rt.world.member(30002, 20006)).toBeDefined();
        expect(events.pop()).toMatchObject({
            kind: 'group_member_join',
            userUin: 20006,
            joinType: 'approve',
        });
        expect(
            (await json('POST', '/api/mock/requests/mock-req-3/resolve', { approve: false }))
                .status,
        ).toBe(400);
        expect((await json('POST', '/api/mock/requests/mock-req-2/resolve', {})).status).toBe(400);
    });
});

describe('mock media, avatars and faults', () => {
    it('uploads media once and serves it without auth, inline only for safe types', async () => {
        const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
        const form = new FormData();
        form.set('file', new File([bytes], 'pic.png', { type: 'image/png' }));
        const uploaded = await app.request('/api/mock/media', { method: 'POST', body: form });
        expect(uploaded.status).toBe(201);
        const media = (
            (await uploaded.json()) as { media: { id: string; url: string; source: string } }
        ).media;
        expect(media).toMatchObject({ fileName: 'pic.png', mime: 'image/png', size: 7 });
        expect(media.url).toBe(`/mock-media/${media.id}`);
        expect(media.source).toBe(`mock://media/${media.id}`);

        const served = await app.request(media.url);
        expect(served.status).toBe(200);
        expect(served.headers.get('Content-Type')).toBe('image/png');
        expect(served.headers.get('Content-Disposition')).toContain('inline');
        expect(new Uint8Array(await served.arrayBuffer())).toEqual(bytes);

        const html = new FormData();
        html.set('file', new File(['<script>alert(1)</script>'], 'x.html', { type: 'text/html' }));
        const uploadedHtml = (await (
            await app.request('/api/mock/media', { method: 'POST', body: html })
        ).json()) as { media: { url: string } };
        const servedHtml = await app.request(uploadedHtml.media.url);
        expect(servedHtml.headers.get('Content-Disposition')).toContain('attachment');

        expect((await app.request('/mock-media/00000000000000000000000000000000')).status).toBe(
            404,
        );
        expect((await app.request('/mock-media/nope')).status).toBe(404);
        expect(
            (await app.request('/api/mock/media', { method: 'POST', body: new FormData() })).status,
        ).toBe(400);
    });

    it('draws an identicon per account', async () => {
        const avatar = await app.request('/mock-avatar/20001');
        expect(avatar.status).toBe(200);
        expect(avatar.headers.get('Content-Type')).toContain('image/svg+xml');
        expect(await avatar.text()).toContain('<svg');
        expect((await app.request('/mock-avatar/12')).status).toBe(400);
    });

    it('manages fault rules and resets to the presets', async () => {
        expect(
            (await faultJson('GET', '/api/mock/faults')).body.rules.map(
                (rule: { id: string }) => rule.id,
            ),
        ).toEqual(['send-fail-once', 'send-delay-2s', 'send-fail-30']);
        const upserted = await faultJson('PUT', '/api/mock/faults', {
            id: 'custom',
            method: 'message.sendGroup',
            enabled: true,
            scope: { kind: 'group', groupId: 30001 },
            effect: { type: 'error', message: 'nope' },
        });
        expect(
            upserted.body.rules.find((rule: { id: string }) => rule.id === 'custom'),
        ).toMatchObject({ enabled: true, hits: 0 });
        expect(
            (
                await json('PUT', '/api/mock/faults', {
                    id: 'bad',
                    method: '???',
                    effect: { type: 'error', message: 'x' },
                })
            ).status,
        ).toBe(400);

        const patched = await faultJson('PUT', '/api/mock/faults/custom', { enabled: false });
        expect(
            patched.body.rules.find((rule: { id: string }) => rule.id === 'custom'),
        ).toMatchObject({ enabled: false, method: 'message.sendGroup' });
        expect((await json('PUT', '/api/mock/faults/missing', { enabled: true })).status).toBe(404);

        expect(
            (await faultJson('POST', '/api/mock/faults/send-fail-once/trigger')).body.rules[0],
        ).toMatchObject({ enabled: true, remaining: 1 });
        expect((await faultJson('DELETE', '/api/mock/faults/custom')).body.rules).toHaveLength(3);
        expect((await json('DELETE', '/api/mock/faults/custom')).status).toBe(404);
        await json('PUT', '/api/mock/faults', {
            id: 'custom2',
            method: '*',
            effect: { type: 'delay', ms: 1 },
        });
        expect((await faultJson('POST', '/api/mock/faults/reset')).body.rules).toHaveLength(3);
    });
});

describe('mock stream', () => {
    it('greets with hello and then carries incremental frames', async () => {
        const response = await app.request('/api/mock/stream');
        expect(response.headers.get('Content-Type')).toBe('text/event-stream');
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();

        const readFrame = async (): Promise<MockStreamFrame> => {
            let text = '';

            while (!text.endsWith('\n\n')) {
                const chunk = await reader.read();
                text += decoder.decode(chunk.value, { stream: true });
            }

            return JSON.parse(text.slice('data: '.length).trim()) as MockStreamFrame;
        };

        const hello = await readFrame();
        expect(hello).toMatchObject({ kind: 'hello', botUin: 1234567890, online: true });

        await json('POST', '/api/mock/conversations/u_20001/messages', {
            authorUin: 20001,
            content: 'live',
        });
        const message = await readFrame();
        expect(message).toMatchObject({
            kind: 'message',
            conversationKey: 'u_20001',
            entry: { kind: 'message', elements: [{ type: 'text', text: 'live' }] },
        });
        expect(JSON.stringify(message)).not.toContain('base64');

        await json('POST', '/api/mock/friends/20006');
        const world = await readFrame();
        expect(world).toMatchObject({ kind: 'world', subject: 'contacts', online: true });
        await reader.cancel();
    });
});
