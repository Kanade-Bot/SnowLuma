import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockEntry, MockStreamFrame } from '../src/lib/api/mock-types';
import { createMockStore } from '../src/hooks/use-mock-data';

type FrameSink = (frame: MockStreamFrame) => void;

function message(
    id: string,
    n: number,
    key = 'g_30001',
    extra: Partial<MockEntry> = {},
): MockEntry {
    return {
        kind: 'message',
        id,
        n,
        scope: 'group',
        conversationKey: key,
        groupId: 30001,
        authorUin: 20001,
        author: { nickname: 'a', card: '' },
        isBot: false,
        time: n,
        msgSeq: n,
        msgId: n,
        onebotMessageId: n,
        elements: [{ type: 'text', text: id }],
        recalled: false,
        reactions: [],
        essence: false,
        ...extra,
    };
}

function fakeApi() {
    let sink: FrameSink | null = null;
    const api = {
        mock: {
            status: vi.fn(async () => ({
                mode: 'mock',
                bot: { uin: 1234567890, nickname: 'MockBot' },
                online: true,
                counts: {},
            })),
            getWorld: vi.fn(async () => ({
                version: 1,
                botUin: 1234567890,
                online: true,
                users: [],
                groups: [],
                requests: [],
            })),
            listConversations: vi.fn(async () => ({
                conversations: [{ key: 'g_30001', unread: 0 }],
            })),
            listFaults: vi.fn(async () => ({
                rules: [{ id: 'send-fail-once', enabled: false, hits: 0 }],
            })),
            markRead: vi.fn(async () => ({ success: true, unread: 0 })),
            listMessages: vi.fn(async () => ({
                entries: [message('m1', 1), message('m2', 2)],
                hasMore: true,
            })),
            stream: vi.fn((onFrame: FrameSink) => {
                sink = onFrame;

                return () => {
                    sink = null;
                };
            }),
        },
    };
    return {
        api: api as unknown as Parameters<typeof createMockStore>[0],
        push: (frame: MockStreamFrame) => sink?.(frame),
    };
}

describe('mock data store', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('loads every snapshot once the stream says hello', async () => {
        const { api, push } = fakeApi();
        const store = createMockStore(api);
        const stop = store.start();

        expect(store.getSnapshot().streamStatus).toBe('reconnecting');
        push({ kind: 'hello', version: 7, botUin: 1234567890, online: true });
        await vi.advanceTimersByTimeAsync(0);

        const snapshot = store.getSnapshot();
        expect(snapshot.version).toBe(7);
        expect(snapshot.statusInfo?.bot.nickname).toBe('MockBot');
        expect(snapshot.world?.botUin).toBe(1234567890);
        expect(snapshot.conversations).toEqual([{ key: 'g_30001', unread: 0 }]);
        expect(snapshot.faults[0]?.id).toBe('send-fail-once');
        stop();
        expect(api.mock.stream).toHaveBeenCalledTimes(1);
    });

    it('applies message frames only to open conversations and refreshes the list', async () => {
        const { api, push } = fakeApi();
        const store = createMockStore(api);
        const stop = store.start();
        push({ kind: 'hello', version: 1, botUin: 1234567890, online: true });
        await vi.advanceTimersByTimeAsync(0);
        api.mock.listConversations.mockClear();

        push({ kind: 'message', version: 2, conversationKey: 'g_30001', entry: message('m9', 9) });
        expect(store.getSnapshot().entries.size).toBe(0);

        await store.openConversation('g_30001');
        expect(
            store
                .getSnapshot()
                .entries.get('g_30001')
                ?.map((entry) => entry.id),
        ).toEqual(['m1', 'm2']);
        expect(api.mock.markRead).toHaveBeenCalledWith('g_30001');

        push({ kind: 'message', version: 3, conversationKey: 'g_30001', entry: message('m9', 9) });
        push({ kind: 'message', version: 4, conversationKey: 'g_30001', entry: message('m0', 0) });
        push({
            kind: 'message_updated',
            version: 5,
            conversationKey: 'g_30001',
            entry: message('m2', 2, 'g_30001', { recalled: true }),
        });
        expect(
            store
                .getSnapshot()
                .entries.get('g_30001')
                ?.map((entry) => [entry.id, entry.recalled]),
        ).toEqual([
            ['m0', false],
            ['m1', false],
            ['m2', true],
            ['m9', false],
        ]);

        await vi.advanceTimersByTimeAsync(200);
        expect(api.mock.listConversations).toHaveBeenCalled();
        stop();
    });

    it('marks the open conversation read as messages stream in', async () => {
        const { api, push } = fakeApi();
        const store = createMockStore(api);
        const stop = store.start();
        push({ kind: 'hello', version: 1, botUin: 1234567890, online: true });
        await vi.advanceTimersByTimeAsync(0);
        await store.openConversation('g_30001');
        api.mock.markRead.mockClear();
        api.mock.listConversations.mockClear();

        push({ kind: 'message', version: 2, conversationKey: 'g_30001', entry: message('m9', 9) });
        push({
            kind: 'message',
            version: 3,
            conversationKey: 'g_30001',
            entry: message('m10', 10),
        });
        push({
            kind: 'message_updated',
            version: 4,
            conversationKey: 'g_30001',
            entry: message('m9', 9, 'g_30001', { recalled: true }),
        });
        push({
            kind: 'message',
            version: 5,
            conversationKey: 'u_20002',
            entry: message('m1', 1, 'u_20002'),
        });
        await vi.advanceTimersByTimeAsync(200);

        // One coalesced marker for the open conversation; other conversations stay unread.
        expect(api.mock.markRead).toHaveBeenCalledTimes(1);
        expect(api.mock.markRead).toHaveBeenCalledWith('g_30001');
        expect(api.mock.listConversations).toHaveBeenCalledTimes(1);
        expect(api.mock.markRead.mock.invocationCallOrder[0]).toBeLessThan(
            api.mock.listConversations.mock.invocationCallOrder[0]!,
        );
        stop();
    });

    it('pages older entries and stops at the end', async () => {
        const { api } = fakeApi();
        api.mock.listMessages
            .mockResolvedValueOnce({ entries: [message('m3', 3), message('m4', 4)], hasMore: true })
            .mockResolvedValueOnce({
                entries: [message('m1', 1), message('m2', 2)],
                hasMore: false,
            });
        const store = createMockStore(api);

        await store.openConversation('g_30001');
        expect(store.getSnapshot().hasMore.has('g_30001')).toBe(true);
        await store.loadOlder('g_30001');
        expect(api.mock.listMessages).toHaveBeenLastCalledWith('g_30001', { before: 3, limit: 50 });
        expect(
            store
                .getSnapshot()
                .entries.get('g_30001')
                ?.map((entry) => entry.id),
        ).toEqual(['m1', 'm2', 'm3', 'm4']);
        expect(store.getSnapshot().hasMore.has('g_30001')).toBe(false);
        await store.loadOlder('g_30001');
        expect(api.mock.listMessages).toHaveBeenCalledTimes(2);
    });

    it('keeps load errors visible and recovers on the next open', async () => {
        const { api } = fakeApi();
        api.mock.listMessages.mockRejectedValueOnce(new Error('会话不存在'));
        const store = createMockStore(api);

        await store.openConversation('u_99999');
        expect(store.getSnapshot().loadErrors.get('u_99999')).toBe('会话不存在');
        expect(store.getSnapshot().loading.size).toBe(0);

        await store.openConversation('u_99999');
        expect(store.getSnapshot().loadErrors.has('u_99999')).toBe(false);
        expect(store.getSnapshot().entries.get('u_99999')).toHaveLength(2);
    });

    it('refetches the world on contact frames and follows the fault feed', async () => {
        const { api, push } = fakeApi();
        const store = createMockStore(api);
        const stop = store.start();
        push({ kind: 'hello', version: 1, botUin: 1234567890, online: true });
        await vi.advanceTimersByTimeAsync(0);
        api.mock.getWorld.mockClear();

        push({ kind: 'world', version: 2, subject: 'contacts', online: true });
        push({ kind: 'request', version: 3, requests: [] });
        push({
            kind: 'fault',
            version: 3,
            event: 'changed',
            rules: [
                {
                    id: 'send-delay-2s',
                    name: 'delay',
                    enabled: true,
                    method: 'message.send*',
                    effect: { type: 'delay', ms: 2000 },
                    hits: 3,
                },
            ],
        });
        await vi.advanceTimersByTimeAsync(200);

        expect(store.getSnapshot().faults[0]).toMatchObject({ id: 'send-delay-2s', hits: 3 });
        expect(api.mock.getWorld).toHaveBeenCalledTimes(1);
        stop();
    });

    it('recovers fault rules from a fresh list when the stream reconnects', async () => {
        const { api, push } = fakeApi();
        const store = createMockStore(api);
        const stop = store.start();
        push({ kind: 'hello', version: 1, botUin: 1234567890, online: true });
        await vi.advanceTimersByTimeAsync(0);
        expect(api.mock.listFaults).toHaveBeenCalledTimes(1);

        // A rule fired while the stream was down: no frame will ever say so.
        api.mock.listFaults.mockResolvedValueOnce({
            rules: [
                {
                    id: 'send-fail-once',
                    name: '下一次发送失败',
                    enabled: true,
                    method: 'message.send*',
                    effect: { type: 'error', message: 'x' },
                    hits: 7,
                },
            ],
        });
        push({ kind: 'hello', version: 2, botUin: 1234567890, online: true });
        await vi.advanceTimersByTimeAsync(0);

        expect(api.mock.listFaults).toHaveBeenCalledTimes(2);
        expect(store.getSnapshot().faults[0]).toMatchObject({ id: 'send-fail-once', hits: 7 });
        stop();
    });

    it('drops loaded pages when the world is reset', async () => {
        const { api, push } = fakeApi();
        const store = createMockStore(api);
        const stop = store.start();
        push({ kind: 'hello', version: 1, botUin: 1234567890, online: true });
        await vi.advanceTimersByTimeAsync(0);
        await store.openConversation('g_30001');
        api.mock.listMessages.mockClear();

        push({ kind: 'world', version: 2, subject: 'reset', online: true });
        expect(store.getSnapshot().entries.size).toBe(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(api.mock.listMessages).toHaveBeenCalledWith('g_30001', { limit: 50 });
        stop();
    });
});
