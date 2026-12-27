import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../src/lib/api/client';
import { createMockClient, type MockHttp } from '../src/lib/api/mock-client';
import { mockMediaSrc } from '../src/lib/api/mock-types';

function fakeHttp(): MockHttp & { calls: Array<[string, string, unknown]> } {
    const calls: Array<[string, string, unknown]> = [];

    return {
        calls,
        json: vi.fn(async (method, url, body) => {
            calls.push([method, url, body]);
            return { ok: true };
        }),
        stream: vi.fn(() => () => undefined),
        upload: vi.fn(async (url, form) => {
            calls.push(['POST', url, form]);
            return { success: true, media: { id: 'a'.repeat(32) } };
        }),
    };
}

describe('mock API namespace', () => {
    it('maps every call onto /api/mock with the right method and path', async () => {
        const http = fakeHttp();
        const mock = createMockClient(http);

        await mock.status();
        await mock.getWorld();
        await mock.exportWorld();
        await mock.importWorld({ format: 1 });
        await mock.resetWorld();
        await mock.resetWorld({ format: 1 });
        // The seeded reset is checked below and then dropped from the recorded list.
        const seededReset = http.calls.splice(5, 1)[0];
        expect(seededReset?.[2]).toEqual({ seed: { format: 1 } });
        await mock.listUsers();
        await mock.addUser({ uin: 21001, nickname: 'x' });
        await mock.updateUser(21001, { nickname: 'y' });
        await mock.removeUser(21001);
        await mock.generateUsers({ count: 3, seed: 's' });
        await mock.addFriend(20006);
        await mock.removeFriend(20006);
        await mock.addGroup({ groupId: 30003, name: 'g', ownerUin: 20001 });
        await mock.updateGroup(30003, { name: 'h' });
        await mock.removeGroup(30003);
        await mock.addMember(30001, { uin: 20006, joinType: 'invite', operatorUin: 20001 });
        await mock.updateMember(30001, 20006, { card: 'c', operatorUin: 20001 });
        await mock.removeMember(30001, 20006, { leaveType: 'kick', operatorUin: 20002 });
        await mock.listConversations();
        await mock.markRead('u_20001');
        await mock.listMessages('g_30001', { before: 12, limit: 20 });
        await mock.sendMessage('u_20001', { authorUin: 20001, content: 'hi' });
        await mock.clearMessages('g_30001');
        await mock.recall('m4');
        await mock.recall('m4', 20002);
        await mock.react('m2', { uin: 20001, emojiId: '128' });
        await mock.setEssence('m2', { operatorUin: 20001, set: true });
        await mock.poke({ conversationKey: 'g_30001', fromUin: 20001 });
        await mock.inputStatus({ peerUin: 20001, eventType: 1 });
        await mock.profileLike({ fromUin: 20001, times: 3 });
        await mock.botOffline({ tag: 'T' });
        await mock.setSession({ online: false });
        await mock.createRequest({ type: 'friend', fromUin: 20006 });
        await mock.resolveRequest('mock-req-1', { approve: true });
        await mock.listFaults();
        await mock.upsertFault({ id: 'x', method: '*', effect: { type: 'delay', ms: 1 } });
        await mock.updateFault('x', { enabled: true });
        await mock.removeFault('x');
        await mock.triggerFault('send-fail-once');
        await mock.resetFaults();

        expect(http.calls.map(([method, url]) => `${method} ${url}`)).toEqual([
            'GET /api/mock/status',
            'GET /api/mock/world',
            'GET /api/mock/world/export',
            'POST /api/mock/world/import',
            'POST /api/mock/world/reset',
            'GET /api/mock/users',
            'POST /api/mock/users',
            'PATCH /api/mock/users/21001',
            'DELETE /api/mock/users/21001',
            'POST /api/mock/users/generate',
            'POST /api/mock/friends/20006',
            'DELETE /api/mock/friends/20006',
            'POST /api/mock/groups',
            'PATCH /api/mock/groups/30003',
            'DELETE /api/mock/groups/30003',
            'POST /api/mock/groups/30001/members',
            'PATCH /api/mock/groups/30001/members/20006',
            'DELETE /api/mock/groups/30001/members/20006?leaveType=kick&operatorUin=20002',
            'GET /api/mock/conversations',
            'POST /api/mock/conversations/u_20001/read',
            'GET /api/mock/conversations/g_30001/messages?before=12&limit=20',
            'POST /api/mock/conversations/u_20001/messages',
            'DELETE /api/mock/conversations/g_30001/messages',
            'POST /api/mock/messages/m4/recall',
            'POST /api/mock/messages/m4/recall',
            'POST /api/mock/messages/m2/react',
            'POST /api/mock/messages/m2/essence',
            'POST /api/mock/events/poke',
            'POST /api/mock/events/input-status',
            'POST /api/mock/events/profile-like',
            'POST /api/mock/events/bot-offline',
            'POST /api/mock/events/session',
            'POST /api/mock/requests',
            'POST /api/mock/requests/mock-req-1/resolve',
            'GET /api/mock/faults',
            'PUT /api/mock/faults',
            'PUT /api/mock/faults/x',
            'DELETE /api/mock/faults/x',
            'POST /api/mock/faults/send-fail-once/trigger',
            'POST /api/mock/faults/reset',
        ]);
        expect(http.calls[21]?.[2]).toEqual({ authorUin: 20001, content: 'hi' });
        expect(http.calls[24]?.[2]).toEqual({ operatorUin: 20002 });
        expect(http.calls[4]?.[2]).toEqual({});
        expect(http.calls[30]?.[2]).toEqual({ tag: 'T' });
    });

    it('uploads media as multipart and subscribes to the mock stream', async () => {
        const http = fakeHttp();
        const mock = createMockClient(http);
        const file = new File(['abc'], 'a.png', { type: 'image/png' });
        const onProgress = vi.fn();

        await expect(mock.uploadMedia(file, { onProgress })).resolves.toEqual({
            success: true,
            media: { id: 'a'.repeat(32) },
        });
        const form = http.calls[0]?.[2] as FormData;
        expect(form).toBeInstanceOf(FormData);
        expect((form.get('file') as File).name).toBe('a.png');

        const onFrame = vi.fn();
        const onStatus = vi.fn();
        mock.stream(onFrame, onStatus);
        expect(http.stream).toHaveBeenCalledWith('/api/mock/stream', onFrame, onStatus);
    });

    it('rejects status with ApiError(404) outside mock mode', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(JSON.stringify({ status: 'failed', message: 'Unauthorized' }), {
                        status: 404,
                    }),
            ),
        );

        try {
            const client = createApiClient({ tokenStore: { load: () => 'token', save: vi.fn() } });
            await expect(client.mock.status()).rejects.toMatchObject({
                name: 'ApiError',
                status: 404,
            });
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

describe('mock media references', () => {
    it('turns stored references into WebUI paths and leaves remote URLs alone', () => {
        expect(mockMediaSrc('mock://media/abc')).toBe('/mock-media/abc');
        expect(mockMediaSrc('http://127.0.0.1:5099/mock-media/abc')).toBe('/mock-media/abc');
        expect(mockMediaSrc('https://example.com/a.png')).toBe('https://example.com/a.png');
        expect(mockMediaSrc('')).toBeUndefined();
        expect(mockMediaSrc(undefined)).toBeUndefined();
    });
});
