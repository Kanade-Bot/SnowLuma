import { IdentityService } from '@snowluma/protocol/identity-service';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockNotFoundError, MockValidationError } from '../src/mock/errors';
import { isMockUin } from '../src/mock/world/guards';
import { syncIdentity, uidForUin } from '../src/mock/world/identity-sync';
import { MockWorldStore } from '../src/mock/world/persist';
import { createSeedData, DEFAULT_MOCK_BOT_UIN } from '../src/mock/world/seed';
import type { MockWorldData } from '../src/mock/world/types';
import { MUTE_PERMANENT } from '../src/mock/world/types';
import { parseWorldData } from '../src/mock/world/validate';
import { MockWorld } from '../src/mock/world/world';

const tempDirs: string[] = [];

function tempDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'snowluma-mock-world-'));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tempDirs.length) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('mock world seed', () => {
    it('plants the bot, three friends and two groups with contrasting roles', () => {
        const world = MockWorld.seed({ now: 1_800_000_000 });
        const bot = DEFAULT_MOCK_BOT_UIN;

        expect(world.botUin).toBe(bot);
        expect(world.friends().map((user) => user.uin)).toEqual([20001, 20002, 20003]);
        expect(world.botRole(30001)).toBe('member');
        expect(world.botRole(30002)).toBe('owner');
        expect(world.group(30001)?.ownerUin).toBe(20001);
        expect(world.member(30001, 20002)?.role).toBe('admin');
        expect(world.user(20006)?.isFriend).toBe(false);
        expect(
            world.groups.some((group) => group.members.some((member) => member.uin === 20006)),
        ).toBe(false);
        expect(world.messages.map((message) => message.id)).toEqual(['m1', 'm2', 'm3']);
    });

    it('honours a custom bot account everywhere the seed mentions it', () => {
        const world = MockWorld.seed({ botUin: 12345678 });

        expect(world.botRole(30002)).toBe('owner');
        expect(world.member(30001, 12345678)).toBeDefined();
        expect(() => MockWorld.seed({ botUin: 1234 })).toThrow(MockValidationError);
    });
});

describe('mock world sequences', () => {
    it('shares one group sequence between every sender, the bot included', () => {
        const world = MockWorld.seed();
        const first = world.appendMessage({
            scope: 'group',
            groupId: 30001,
            authorUin: 20001,
            elements: [{ type: 'text', text: 'a' }],
            time: 10,
        });
        const second = world.appendMessage({
            scope: 'group',
            groupId: 30001,
            authorUin: world.botUin,
            elements: [{ type: 'text', text: 'b' }],
            time: 11,
        });
        const other = world.appendMessage({
            scope: 'group',
            groupId: 30002,
            authorUin: 20005,
            elements: [{ type: 'text', text: 'c' }],
            time: 12,
        });

        expect(first.msgSeq).toBe(2);
        expect(second.msgSeq).toBe(3);
        expect(other.msgSeq).toBe(2);
        expect(first.msgId).toBeGreaterThanOrEqual(1);
        expect(first.msgId).toBeLessThanOrEqual(0xffffffff);
        expect(first.id).toBe('m4');
        expect(second.n).toBe(5);
    });

    it('keeps a conversation-wide sequence and sender-local sequences for private chats', () => {
        const world = MockWorld.seed();
        const incoming = world.appendMessage({
            scope: 'private',
            peerUin: 20002,
            authorUin: 20002,
            elements: [{ type: 'text', text: 'hi' }],
            time: 10,
        });
        const outgoing = world.appendMessage({
            scope: 'private',
            peerUin: 20002,
            authorUin: world.botUin,
            elements: [{ type: 'text', text: 'yo' }],
            time: 11,
        });
        const elsewhere = world.appendMessage({
            scope: 'private',
            peerUin: 20002,
            authorUin: 20002,
            elements: [{ type: 'text', text: 'again' }],
            time: 12,
        });

        expect(incoming).toMatchObject({ ntMsgSeq: 1, msgSeq: 1, clientSeq: 1, peerUin: 20002 });
        expect(outgoing).toMatchObject({ ntMsgSeq: 2, msgSeq: 1, clientSeq: 1 });
        expect(elsewhere).toMatchObject({ ntMsgSeq: 3, msgSeq: 2, clientSeq: 2 });
    });

    it('keys temp-session sequences on both the peer and the source group', () => {
        const world = MockWorld.seed();
        const first = world.appendMessage({
            scope: 'temp',
            peerUin: 20004,
            groupId: 30001,
            authorUin: 20004,
            elements: [{ type: 'text', text: 'x' }],
            time: 10,
        });
        const second = world.appendMessage({
            scope: 'temp',
            peerUin: 20004,
            groupId: 30002,
            authorUin: 20004,
            elements: [{ type: 'text', text: 'y' }],
            time: 11,
        });

        expect(first).toMatchObject({ ntMsgSeq: 1, groupId: 30001 });
        expect(second).toMatchObject({ ntMsgSeq: 1, groupId: 30002 });
        expect(world.entryKey(second)).toBe('t_20004_30002');
    });

    it('hands out randoms that never collide and never leave the uint32 range', () => {
        const world = MockWorld.seed();
        const seen = new Set<number>();

        for (let index = 0; index < 500; index += 1) {
            const value = world.allocRandom();
            expect(value).toBeGreaterThanOrEqual(1);
            expect(value).toBeLessThanOrEqual(0xffffffff);
            expect(seen.has(value)).toBe(false);
            seen.add(value);
        }

        expect(() =>
            world.appendMessage({
                scope: 'group',
                groupId: 30001,
                authorUin: 20001,
                elements: [{ type: 'text', text: 'x' }],
                msgId: 0,
            }),
        ).toThrow(MockValidationError);
        expect(() =>
            world.appendMessage({ scope: 'group', groupId: 30001, authorUin: 20001, elements: [] }),
        ).toThrow(MockValidationError);
    });

    it('rejects messages for unknown conversations', () => {
        const world = MockWorld.seed();

        expect(() =>
            world.appendMessage({
                scope: 'group',
                groupId: 99999,
                authorUin: 20001,
                elements: [{ type: 'text', text: 'x' }],
            }),
        ).toThrow(MockNotFoundError);
        expect(() =>
            world.appendMessage({
                scope: 'private',
                peerUin: 99999,
                authorUin: 20001,
                elements: [{ type: 'text', text: 'x' }],
            }),
        ).toThrow(MockNotFoundError);
        expect(() =>
            world.appendMessage({
                scope: 'private',
                peerUin: world.botUin,
                authorUin: 20001,
                elements: [{ type: 'text', text: 'x' }],
            }),
        ).toThrow(MockValidationError);
    });
});

describe('mock world messages', () => {
    it('marks a message recalled once, recording who did it', () => {
        const world = MockWorld.seed();
        const message = world.appendMessage({
            scope: 'group',
            groupId: 30001,
            authorUin: 20001,
            elements: [{ type: 'text', text: 'x' }],
        });

        expect(world.findGroupMessage(30001, message.msgSeq)?.recalled).toBe(false);
        expect(world.markRecalled(message.id, 20002)).toMatchObject({
            recalled: true,
            recalledBy: 20002,
        });
        expect(() => world.markRecalled(message.id, 20002)).toThrow(MockValidationError);
    });

    it('finds private messages by the receipt tuple used for recall', () => {
        const world = MockWorld.seed();
        const outgoing = world.appendMessage({
            scope: 'private',
            peerUin: 20001,
            authorUin: world.botUin,
            elements: [{ type: 'text', text: 'x' }],
            msgId: 777,
        });
        world.appendMessage({
            scope: 'private',
            peerUin: 20001,
            authorUin: 20001,
            elements: [{ type: 'text', text: 'y' }],
            msgId: 778,
        });

        expect(
            world.findPrivateMessage(20001, 'private', {
                authorUin: world.botUin,
                clientSeq: outgoing.clientSeq,
                random: 777,
            })?.id,
        ).toBe(outgoing.id);
        expect(
            world.findPrivateMessage(20001, 'private', { authorUin: world.botUin, random: 778 }),
        ).toBeUndefined();
    });

    it('tracks reactions and essence per group message', () => {
        const world = MockWorld.seed();
        const message = world.appendMessage({
            scope: 'group',
            groupId: 30001,
            authorUin: 20001,
            elements: [{ type: 'text', text: 'x' }],
        });

        world.setReaction(30001, message.msgSeq, '128', 20002, true);
        world.setReaction(30001, message.msgSeq, '128', 20003, true);
        world.setReaction(30001, message.msgSeq, '128', 20002, false);
        world.setReaction(30001, message.msgSeq, '66', 20002, false);

        expect(world.message(message.id)?.reactions).toEqual([{ emojiId: '128', uins: [20003] }]);
        expect(world.setEssence(30001, message.msgSeq, true, 20001)).toMatchObject({
            essence: true,
            essenceBy: 20001,
        });
        expect(world.setEssence(30001, 999, true, 20001)).toBeUndefined();
    });

    it('merges messages and system lines in insertion order and pages below a cursor', () => {
        const world = MockWorld.seed();
        const line = world.appendSystemLine({
            scope: 'group',
            groupId: 30001,
            text: 'someone joined',
        });
        const message = world.appendMessage({
            scope: 'group',
            groupId: 30001,
            authorUin: 20004,
            elements: [{ type: 'text', text: 'hello' }],
        });

        expect(world.conversationEntries('g_30001').map((entry) => entry.id)).toEqual([
            'm1',
            line.id,
            message.id,
        ]);
        const page = world.sliceConversation('g_30001', message.n, 1);
        expect(page.entries.map((entry) => entry.id)).toEqual([line.id]);
        expect(page.hasMore).toBe(true);
        expect(world.sliceConversation('g_30001', message.n, 2).hasMore).toBe(false);
        expect(world.sliceConversation('g_30001', undefined, 1)).toEqual({
            entries: [expect.objectContaining({ id: message.id })],
            hasMore: true,
        });
        expect(world.conversationEntries('nonsense')).toEqual([]);
    });

    it('lists every conversation the tester can open and clears one without touching others', () => {
        const world = MockWorld.seed();
        const stranger = world.appendMessage({
            scope: 'private',
            peerUin: 20006,
            authorUin: 20006,
            elements: [{ type: 'text', text: 'psst' }],
        });
        const keys = world.conversations().map((info) => info.key);

        expect(keys).toContain('g_30001');
        expect(keys).toContain('g_30002');
        expect(keys).toContain('u_20001');
        expect(keys).toContain('u_20006');
        expect(world.conversations().find((info) => info.key === 'u_20006')).toMatchObject({
            lastN: stranger.n,
            messageCount: 1,
        });

        expect(world.clearConversation('u_20006')).toBe(1);
        expect(world.conversationEntries('u_20006')).toEqual([]);
        expect(world.messages.some((entry) => entry.scope === 'group')).toBe(true);
        expect(() => world.clearConversation('nope')).toThrow(MockValidationError);
    });
});

describe('mock world roster', () => {
    it('validates accounts and refuses to delete the bot or a group owner', () => {
        const world = MockWorld.seed();

        expect(isMockUin(12345)).toBe(true);
        expect(isMockUin(1234)).toBe(false);
        expect(isMockUin(5000000000)).toBe(false);
        expect(() => world.addUser({ uin: 1234, nickname: 'x' })).toThrow(MockValidationError);
        expect(() => world.addUser({ uin: 20001, nickname: 'dup' })).toThrow(MockValidationError);
        expect(() => world.removeUser(world.botUin)).toThrow(MockValidationError);
        expect(() => world.removeUser(20001)).toThrow(/群主/);
        expect(() => world.setFriend(world.botUin, true)).toThrow(MockValidationError);
    });

    it('drops memberships when a user is deleted and keeps their messages', () => {
        const world = MockWorld.seed();
        const message = world.appendMessage({
            scope: 'group',
            groupId: 30001,
            authorUin: 20004,
            elements: [{ type: 'text', text: 'bye' }],
        });
        world.removeUser(20004);

        expect(world.user(20004)).toBeUndefined();
        expect(world.member(30001, 20004)).toBeUndefined();
        expect(world.message(message.id)?.authorUin).toBe(20004);
    });

    it('ranks owner above admin above member and never above oneself', () => {
        const world = MockWorld.seed();
        const group = world.requireGroup(30001);

        expect(world.outranks(group, 20001, 20002)).toBe(true);
        expect(world.outranks(group, 20002, world.botUin)).toBe(true);
        expect(world.outranks(group, 20002, 20001)).toBe(false);
        expect(world.outranks(group, 20002, 20002)).toBe(false);
        expect(world.outranks(group, 99999, 20002)).toBe(false);
    });

    it('promotes the longest-standing admin when the owner leaves and dissolves an empty group', () => {
        const world = MockWorld.seed();
        world.updateMember(30002, 20001, { joinTime: 5 });
        world.updateMember(30002, 20005, { joinTime: 9 });
        world.removeMember(30002, world.botUin);

        expect(world.group(30002)).toMatchObject({ ownerUin: 20001 });
        expect(world.member(30002, 20001)?.role).toBe('owner');
        world.removeMember(30002, 20001);
        world.removeMember(30002, 20005);
        expect(world.group(30002)).toBeUndefined();
    });

    it('transfers ownership explicitly and protects the owner role', () => {
        const world = MockWorld.seed();

        expect(() => world.updateMember(30002, world.botUin, { role: 'member' })).toThrow(
            MockValidationError,
        );
        expect(() => world.updateGroup(30002, { ownerUin: 99999 })).toThrow(MockValidationError);
        world.updateGroup(30002, { ownerUin: 20001 });

        expect(world.group(30002)).toMatchObject({ ownerUin: 20001 });
        expect(world.member(30002, world.botUin)?.role).toBe('admin');
        expect(world.member(30002, 20001)?.role).toBe('owner');
        expect(world.updateMember(30002, 20005, { role: 'owner' })).toMatchObject({
            role: 'owner',
        });
        expect(world.member(30002, 20001)?.role).toBe('admin');
    });

    it('treats mute state as QQ does: expiry in the future or the permanent marker', () => {
        const world = MockWorld.seed();
        world.updateMember(30001, 20003, { shutUpUntil: 1000 });
        world.updateMember(30001, 20004, { shutUpUntil: MUTE_PERMANENT });
        world.setGroupMuteAll(30002, 500);

        expect(world.isMuted(world.member(30001, 20003)!, 999)).toBe(true);
        expect(world.isMuted(world.member(30001, 20003)!, 1000)).toBe(false);
        expect(world.isMuted(world.member(30001, 20004)!, 10 ** 12)).toBe(true);
        expect(world.isGroupAllMuted(world.requireGroup(30002), 499)).toBe(true);
        expect(world.isGroupAllMuted(world.requireGroup(30002), 501)).toBe(false);
    });
});

describe('mock world requests', () => {
    it('numbers flags, moves status in one direction and resolves once', () => {
        const world = MockWorld.seed();
        const friend = world.addRequest({ type: 'friend', fromUin: 20006, comment: 'hello' });
        world.addGroup({ groupId: 30003, name: 'elsewhere', ownerUin: 20001 });
        expect(() =>
            world.addRequest({ type: 'group_invite', fromUin: 20001, groupId: 30001 }),
        ).toThrow(/已经在群/);
        const invite = world.addRequest({ type: 'group_invite', fromUin: 20001, groupId: 30003 });

        expect(friend).toMatchObject({ flag: 'mock-req-1', sequence: 1, status: 'pending' });
        expect(invite).toMatchObject({ flag: 'mock-req-2', sequence: 2, groupId: 30003 });
        expect(world.pendingGroupRequests().map((request) => request.flag)).toEqual(['mock-req-2']);
        expect(world.setRequestStatus(friend.flag, 'approved', 'bot')).toMatchObject({
            status: 'approved',
            resolvedBy: 'bot',
        });
        expect(() => world.setRequestStatus(friend.flag, 'rejected', 'tester')).toThrow(
            MockValidationError,
        );
        expect(() => world.setRequestStatus('mock-req-99', 'approved', 'bot')).toThrow(
            MockNotFoundError,
        );
        expect(() =>
            world.addRequest({ type: 'group_invite', fromUin: 20006, groupId: 30001 }),
        ).toThrow(MockValidationError);
    });
});

describe('mock world persistence', () => {
    it('round-trips a changed world through JSON', () => {
        const world = MockWorld.seed();
        world.appendMessage({
            scope: 'group',
            groupId: 30001,
            authorUin: 20001,
            elements: [
                { type: 'at', targetUin: world.botUin, text: '@bot ' },
                { type: 'text', text: 'hi' },
            ],
        });
        world.addRequest({ type: 'friend', fromUin: 20006 });
        const parsed: MockWorldData = parseWorldData(JSON.parse(JSON.stringify(world.data)));

        expect(parsed).toEqual(world.data);
        expect(MockWorld.fromData(parsed).conversationEntries('g_30001').length).toBe(2);
    });

    it('rejects documents that are not a consistent world', () => {
        const base = () => JSON.parse(JSON.stringify(createSeedData())) as MockWorldData;

        expect(() => parseWorldData({ ...base(), format: 2 })).toThrow(/format/);
        expect(() => parseWorldData({ ...base(), botUin: 1234 })).toThrow(/botUin/);
        expect(() => parseWorldData({ ...base(), users: [] })).toThrow(/bot 账号/);

        const duplicate = base();
        duplicate.users.push({ ...duplicate.users[1]! });
        expect(() => parseWorldData(duplicate)).toThrow(/重复/);

        const dangling = base();
        dangling.groups[0]!.members.push({
            uin: 55555,
            role: 'member',
            card: '',
            title: '',
            joinTime: 1,
            shutUpUntil: 0,
        });
        expect(() => parseWorldData(dangling)).toThrow(/不存在的用户 55555/);

        const badElement = base();
        badElement.messages[0]!.elements = [{ type: 'nope', text: 'x' } as never];
        expect(() => parseWorldData(badElement)).toThrow(/type/);

        const badOwner = base();
        badOwner.groups[0]!.ownerUin = 20003;
        expect(() => parseWorldData(badOwner)).toThrow(/群主/);

        expect(() => parseWorldData(null)).toThrow(MockValidationError);
        expect(() => parseWorldData([])).toThrow(MockValidationError);
    });

    it('stores the document atomically, loads it back and backs it up before a reset', async () => {
        const dir = tempDir();
        const file = path.join(dir, 'data', 'mock', 'world.json');
        const store = new MockWorldStore(file, {
            backupDirectory: path.join(dir, 'backups'),
            debounceMs: 5,
        });
        expect(store.load()).toBeUndefined();

        const world = MockWorld.seed();
        const changes: number[] = [];
        world.subscribe((event) => {
            changes.push(event.version);
            store.schedule(world);
        });
        world.addUser({ uin: 21001, nickname: 'stored' });
        world.setFriend(21001, true);
        await new Promise((resolve) => setTimeout(resolve, 20));
        await store.flush();

        expect(changes).toEqual([1, 2]);
        expect(store.load()?.user(21001)).toMatchObject({ nickname: 'stored', isFriend: true });
        expect(JSON.parse(readFileSync(file, 'utf8')).users.at(-1)).toMatchObject({ uin: 21001 });

        writeFileSync(file, '{}');
        expect(() => store.load()).toThrow(MockValidationError);
        await store.backup('test');
        expect(readFileSync(path.join(dir, 'backups', 'world.json.test'), 'utf8')).toBe('{}');
        store.dispose();
    });

    it('generates deterministic users that never collide with existing accounts', () => {
        const world = MockWorld.seed();
        const first = world.generateUsers({ count: 20, seed: 'alpha' });
        const again = MockWorld.seed().generateUsers({ count: 20, seed: 'alpha' });
        const other = world.generateUsers({ count: 20, seed: 'beta' });

        expect(first.map((user) => [user.uin, user.nickname])).toEqual(
            again.map((user) => [user.uin, user.nickname]),
        );
        expect(other.some((user) => first.some((existing) => existing.uin === user.uin))).toBe(
            false,
        );
        expect(
            new Set(
                world.users.map((user) => user.uin).filter((uin) => uin >= 21000 && uin < 100000),
            ).size,
        ).toBe(40);
        expect(() => world.generateUsers({ count: 0, seed: 'x' })).toThrow(MockValidationError);
        expect(() => world.generateUsers({ count: 20, seed: 'x' })).not.toThrow();
    });
});

describe('identity projection', () => {
    it('mirrors the world into a memory identity service after every contact change', async () => {
        const world = MockWorld.seed();
        const identity = IdentityService.memory(String(world.botUin));
        const sync = () => syncIdentity(world, identity);
        sync();

        expect(identity.nickname).toBe('MockBot');
        expect(identity.selfProfile?.uid).toBe(uidForUin(world.botUin));
        expect(identity.friends.map((friend) => friend.uin)).toEqual([20001, 20002, 20003]);
        expect(identity.findGroupMember(30001, 20002)).toMatchObject({
            role: 'admin',
            card: '',
            isRobot: false,
        });
        expect(identity.findUidByUin(20005)).toBe('mock_u_20005');
        expect(identity.findUinByUid('mock_u_20006')).toBe(20006);

        world.addRequest({ type: 'group_add', fromUin: 20006, groupId: 30001 });
        world.removeMember(30001, 20004);
        world.updateUser(world.botUin, { nickname: 'Renamed' });
        sync();

        expect(identity.nickname).toBe('Renamed');
        expect(identity.findGroupMember(30001, 20004)).toBeNull();
        expect(identity.groups.map((group) => group.groupId)).toEqual([30001, 30002]);
        expect(await identity.resolveUid(20006, 30001)).toBe('mock_u_20006');
        await identity.close();
    });
});
