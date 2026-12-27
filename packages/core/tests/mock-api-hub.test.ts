import type { QQEventVariant } from '@snowluma/protocol/events';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockBridge } from '../src/mock/bridge/mock-bridge';
import { MockFaultEngine } from '../src/mock/faults';
import { mediaIdFromReference, MockMediaStore } from '../src/mock/media/store';
import { MockWorld } from '../src/mock/world/world';
import {
    MockNotFoundError,
    MockPermissionError,
    MockUnsupportedError,
    MockValidationError,
} from '../src/mock/errors';

const MEDIA_BASE = 'http://127.0.0.1:5099';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

let dir = '';
let world: MockWorld;
let faults: MockFaultEngine;
let media: MockMediaStore;
let bridge: MockBridge;
let events: QQEventVariant[];

beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'snowluma-mock-api-'));
    world = MockWorld.seed();
    faults = new MockFaultEngine();
    media = new MockMediaStore(path.join(dir, 'media'), MEDIA_BASE);
    bridge = new MockBridge(world, faults, media);
    events = [];
    bridge.events.onAny((event) => {
        events.push(event);
    });
});

afterEach(async () => {
    await bridge.dispose();
    rmSync(dir, { recursive: true, force: true });
});

const kinds = () => events.map((event) => event.kind);

describe('mock Api hub default-deny', () => {
    it('fails every unimplemented method with a typed, namespaced error', () => {
        expect(() => bridge.apis.qzone.getFeeds(0)).toThrowError(MockUnsupportedError);

        try {
            bridge.apis.message.getGroupHistory(30001, 1, 10);
        } catch (error) {
            expect(error).toBeInstanceOf(MockUnsupportedError);
            expect((error as MockUnsupportedError).code).toBe('MOCK_UNSUPPORTED');
            expect((error as MockUnsupportedError).capability).toBe('apis.message.getGroupHistory');
            expect((error as Error).message).toContain('mock 不支持 apis.message.getGroupHistory');
        }

        expect(() => bridge.apis.forward.upload([])).toThrow(MockUnsupportedError);
        expect(() => bridge.apis.systemFace.fetchCatalog()).toThrow(MockUnsupportedError);
        expect(() => bridge.sendRawPacket('MessageSvc.PbSendMsg', new Uint8Array())).toThrow(
            MockUnsupportedError,
        );
    });

    it('keeps non-function members and overridden methods intact', () => {
        expect(typeof bridge.apis.contacts.groupInvites).toBe('object');
        expect(typeof bridge.apis.contacts.fetchFriendList).toBe('function');
        expect(bridge.apis.contacts.findGroupInviteCardGroupBySequence(1, 30001)).toBeUndefined();
        expect(bridge.apis.contacts.rememberGroupInviteCardSequence(30001, 1)).toBe(false);
    });
});

describe('mock contacts', () => {
    it('reads the world the way the QQ rosters would', async () => {
        const apis = bridge.apis.contacts;
        expect((await apis.fetchFriendList()).map((friend) => [friend.uin, friend.uid])).toEqual([
            [20001, 'mock_u_20001'],
            [20002, 'mock_u_20002'],
            [20003, 'mock_u_20003'],
        ]);
        expect((await apis.fetchFriendCategories())[0]).toMatchObject({
            memberCount: 3,
            sortId: 1,
        });
        expect(
            (await apis.fetchGroupList()).map((group) => [
                group.groupId,
                group.memberCount,
                group.allMuted,
            ]),
        ).toEqual([
            [30001, 5, false],
            [30002, 3, false],
        ]);
        expect(
            (await apis.fetchGroupMemberList(30001)).map((member) => [
                member.uin,
                member.role,
                member.isRobot,
                member.card,
            ]),
        ).toEqual([
            [20001, 'owner', false, ''],
            [20002, 'admin', false, ''],
            [world.botUin, 'member', false, ''],
            [20003, 'member', false, '月亮'],
            [20004, 'member', false, ''],
        ]);
        expect(await apis.fetchUserProfile(20006)).toMatchObject({
            uin: 20006,
            uid: 'mock_u_20006',
            nickname: '路人甲',
            qidianMasterFlag: 0,
        });
        expect(await apis.fetchUserProfileByUid('mock_u_20005')).toMatchObject({ uin: 20005 });
        await expect(apis.fetchUserProfileByUid('u_abc')).rejects.toBeInstanceOf(MockNotFoundError);
        await expect(apis.fetchUserProfile(99999)).rejects.toBeInstanceOf(MockNotFoundError);
        expect(await apis.fetchGroupDetail(99999)).toBeNull();
        expect(await apis.fetchQidianCorpInfo(20001)).toBeNull();
        expect((await apis.fetchDownloadRKeys()).map((rkey) => rkey.type)).toEqual([
            10, 20, 12, 22, 14, 24, 2,
        ]);
        expect(await apis.fetchGroupRequests(true)).toEqual([]);
    });
});

describe('mock message sends', () => {
    it('records a bot group message and echoes it as the account\u2019s own group_message', async () => {
        const receipt = await bridge.apis.message.sendGroup(30001, [
            { type: 'text', text: 'hello' },
        ]);

        expect(receipt).toMatchObject({
            sequence: 2,
            clientSequence: 0,
            timestamp: receipt.timestamp,
        });
        expect(receipt.random).toBeGreaterThanOrEqual(1);
        const stored = world.findGroupMessage(30001, receipt.sequence)!;
        expect(stored).toMatchObject({ authorUin: world.botUin, msgId: receipt.random });
        expect(receipt.messageId).toBe(receipt.random & 0x7fffffff || receipt.sequence);
        expect(kinds()).toEqual(['group_message']);
        expect(events[0]).toMatchObject({
            kind: 'group_message',
            selfUin: world.botUin,
            senderUin: world.botUin,
            senderRole: 'member',
            groupId: 30001,
            groupName: '摸鱼研究所',
            msgSeq: 2,
            msgId: receipt.random,
            elements: [{ type: 'text', text: 'hello' }],
        });
    });

    it('lets QQ-like permission rules fail the send', async () => {
        world.setGroupMuteAll(30001, 0xffffffff);
        await expect(
            bridge.apis.message.sendGroup(30001, [{ type: 'text', text: 'x' }]),
        ).rejects.toBeInstanceOf(MockPermissionError);

        world.setGroupMuteAll(30001, 0);
        world.updateMember(30001, world.botUin, {
            shutUpUntil: Math.floor(Date.now() / 1000) + 60,
        });
        await expect(
            bridge.apis.message.sendGroup(30001, [{ type: 'text', text: 'x' }]),
        ).rejects.toBeInstanceOf(MockPermissionError);

        world.updateMember(30001, world.botUin, { shutUpUntil: 0 });
        await expect(
            bridge.apis.message.sendGroup(99999, [{ type: 'text', text: 'x' }]),
        ).rejects.toBeInstanceOf(MockNotFoundError);
        await expect(bridge.apis.message.sendGroup(30001, [])).rejects.toBeInstanceOf(
            MockValidationError,
        );
        expect(events).toEqual([]);
    });

    it('records a private message without an echo, because OneBot reports it itself', async () => {
        const receipt = await bridge.apis.message.sendPrivate(20001, [
            { type: 'text', text: 'dm' },
        ]);
        const stored = world.findPrivateMessage(20001, 'private', { authorUin: world.botUin })!;

        expect(stored).toMatchObject({ ntMsgSeq: 2, msgSeq: 1, clientSeq: 1, peerUin: 20001 });
        expect(receipt).toMatchObject({
            sequence: 2,
            clientSequence: 1,
            random: stored.msgId,
            timestamp: stored.time,
        });
        expect(events).toEqual([]);
        await expect(
            bridge.apis.message.sendPrivate(20006, [{ type: 'text', text: 'dm' }]),
        ).rejects.toBeInstanceOf(MockPermissionError);
    });

    it('records a temp-session message only when both the bot and the peer are in the group', async () => {
        const receipt = await bridge.apis.message.sendGroupTempMessage(20004, 30001, [
            { type: 'text', text: 'psst' },
        ]);

        expect(world.findTempMessage(20004, 30001, receipt.sequence)).toMatchObject({
            authorUin: world.botUin,
        });
        expect(events).toEqual([]);
        await expect(
            bridge.apis.message.sendGroupTempMessage(20006, 30001, [{ type: 'text', text: 'x' }]),
        ).rejects.toBeInstanceOf(MockNotFoundError);
    });

    it('recalls the bot\u2019s own group message and refuses others\u2019 without the role', async () => {
        const receipt = await bridge.apis.message.sendGroup(30001, [
            { type: 'text', text: 'oops' },
        ]);
        events.length = 0;
        await bridge.apis.message.recallGroup(30001, receipt.sequence);

        expect(world.findGroupMessage(30001, receipt.sequence)).toMatchObject({
            recalled: true,
            recalledBy: world.botUin,
        });
        expect(events).toEqual([
            {
                kind: 'group_recall',
                time: expect.any(Number),
                selfUin: world.botUin,
                groupId: 30001,
                operatorUin: world.botUin,
                authorUin: world.botUin,
                msgSeq: receipt.sequence,
            },
        ]);
        expect(world.conversationEntries('g_30001').at(-1)).toMatchObject({
            kind: 'system',
            text: expect.stringContaining('撤回了'),
        });

        await expect(bridge.apis.message.recallGroup(30001, 1)).rejects.toBeInstanceOf(
            MockPermissionError,
        );
        await expect(bridge.apis.message.recallGroup(30001, 404)).rejects.toBeInstanceOf(
            MockNotFoundError,
        );
        await expect(
            bridge.apis.message.recallGroup(30001, receipt.sequence),
        ).rejects.toBeInstanceOf(MockValidationError);
    });

    it('recalls a private message by the receipt tuple', async () => {
        const receipt = await bridge.apis.message.sendPrivate(20002, [
            { type: 'text', text: 'typo' },
        ]);
        events.length = 0;
        await bridge.apis.message.recallPrivate(
            20002,
            receipt.clientSequence,
            receipt.sequence,
            receipt.random,
            receipt.timestamp,
        );

        expect(events).toEqual([
            {
                kind: 'friend_recall',
                time: expect.any(Number),
                selfUin: world.botUin,
                userUin: 20002,
                msgSeq: 1,
                clientSeq: 1,
                recalledBySelf: true,
            },
        ]);
        await expect(bridge.apis.message.recallPrivate(20003, 9, 9, 9, 0)).rejects.toBeInstanceOf(
            MockNotFoundError,
        );
        await bridge.apis.message.markGroupRead(30001);
        await bridge.apis.message.markPrivateRead(20001);
        await bridge.apis.message.markAllRead([30001], [20001]);
    });

    it('moves bot media into the store and hands the bot a downloadable URL', async () => {
        const base64 = `base64://${Buffer.from(PNG).toString('base64')}`;
        const receipt = await bridge.apis.message.sendGroup(30001, [
            { type: 'image', url: base64 },
            { type: 'record', url: base64 },
        ]);

        const stored = world.findGroupMessage(30001, receipt.sequence)!;
        const image = stored.elements[0];
        const id = mediaIdFromReference((image as { imageUrl: string }).imageUrl)!;

        expect(id).toMatch(/^[0-9a-f]{32}$/);
        expect(existsSync(path.join(dir, 'media', id))).toBe(true);
        expect(world.mediaRecord(id)).toMatchObject({ mime: 'image/png', size: PNG.length });
        expect(stored.mediaOrigins).toEqual([
            { index: 0, source: expect.stringContaining('base64://'), mediaId: id },
            { index: 1, source: expect.stringContaining('base64://'), mediaId: id },
        ]);
        expect(JSON.stringify(stored).length).toBeLessThan(600);
        expect(events[0]).toMatchObject({
            kind: 'group_message',
            elements: [
                { type: 'image', imageUrl: `${MEDIA_BASE}/mock-media/${id}` },
                { type: 'record', url: `${MEDIA_BASE}/mock-media/${id}` },
            ],
        });
        expect(readdirSync(path.join(dir, 'media'))).toEqual([id]);
    });

    it('fails a send whose media cannot be read instead of showing it as delivered', async () => {
        await expect(
            bridge.apis.message.sendGroup(30001, [{ type: 'image', md5Hex: 'a'.repeat(32) }]),
        ).rejects.toThrow(/没有可读取的源/);
        await expect(
            bridge.apis.message.sendPrivate(20001, [
                { type: 'video', url: 'file:///definitely/missing.mp4' },
            ]),
        ).rejects.toThrow(/无法读取媒体源/);
        expect(world.messages.length).toBe(3);
        expect(events).toEqual([]);
    });
});

describe('mock group administration', () => {
    it('refuses management actions to an ordinary member', async () => {
        await expect(bridge.apis.groupAdmin.kickMember(30001, 20004, false)).rejects.toBeInstanceOf(
            MockPermissionError,
        );
        await expect(bridge.apis.groupAdmin.muteMember(30001, 20004, 60)).rejects.toBeInstanceOf(
            MockPermissionError,
        );
        await expect(bridge.apis.groupAdmin.muteAll(30001, true)).rejects.toBeInstanceOf(
            MockPermissionError,
        );
        await expect(bridge.apis.groupAdmin.setName(30001, 'x')).rejects.toBeInstanceOf(
            MockPermissionError,
        );
        await expect(
            bridge.apis.groupAdmin.setSpecialTitle(30001, 20004, 'x'),
        ).rejects.toBeInstanceOf(MockPermissionError);
        await expect(bridge.apis.groupAdmin.setCard(30001, 20004, 'x')).rejects.toBeInstanceOf(
            MockPermissionError,
        );
    });

    it('applies owner actions, emitting the matching notices and system lines', async () => {
        const apis = bridge.apis.groupAdmin;
        const bot = world.botUin;
        await apis.kickMember(30002, 20005, false, 'spam');
        expect(world.member(30002, 20005)).toBeUndefined();
        expect(events.pop()).toMatchObject({
            kind: 'group_member_leave',
            groupId: 30002,
            userUin: 20005,
            operatorUin: bot,
            leaveType: 'kick',
        });

        await apis.muteMember(30002, 20001, 600);
        expect(events.pop()).toMatchObject({
            kind: 'group_mute',
            groupId: 30002,
            userUin: 20001,
            operatorUin: bot,
            duration: 600,
        });
        expect(world.member(30002, 20001)?.shutUpUntil).toBeGreaterThan(
            Math.floor(Date.now() / 1000),
        );

        await apis.muteAll(30002, true);
        expect(events.pop()).toMatchObject({
            kind: 'group_mute',
            groupId: 30002,
            userUin: 0,
            duration: 0xffffffff,
        });
        expect(world.isGroupAllMuted(world.requireGroup(30002))).toBe(true);
        await apis.muteAll(30002, false);
        expect(world.isGroupAllMuted(world.requireGroup(30002))).toBe(false);

        await apis.setCard(30002, bot, 'the bot');
        expect(events.pop()).toMatchObject({
            kind: 'group_card_change',
            groupId: 30002,
            userUin: bot,
            cardOld: '',
            cardNew: 'the bot',
        });

        await apis.setName(30002, 'renamed');
        expect(events.pop()).toMatchObject({
            kind: 'group_name_change',
            groupId: 30002,
            operatorUin: bot,
            name: 'renamed',
        });

        await apis.setSpecialTitle(30002, 20001, 'vip');
        expect(events.pop()).toMatchObject({
            kind: 'group_title_change',
            groupId: 30002,
            userUin: 20001,
            title: 'vip',
        });

        await apis.setRemark(30002, 'my group');
        expect(world.group(30002)?.remark).toBe('my group');

        await apis.leave(30002);
        expect(world.member(30002, bot)).toBeUndefined();
        expect(events.pop()).toMatchObject({
            kind: 'group_member_leave',
            groupId: 30002,
            userUin: bot,
            leaveType: 'leave',
        });
        expect(world.conversationEntries('g_30002').at(-1)).toMatchObject({
            kind: 'system',
            text: 'MockBot(1234567890) 退出了群聊',
        });
    });

    it('lets an admin act on members but not on admins or the owner', async () => {
        await bridge.apis.groupAdmin.setCard(30001, world.botUin, 'self card');
        expect(world.member(30001, world.botUin)?.card).toBe('self card');
        world.updateMember(30001, world.botUin, { role: 'admin' });

        await bridge.apis.groupAdmin.kickMember(30001, 20004, false);
        await expect(bridge.apis.groupAdmin.kickMember(30001, 20002, false)).rejects.toBeInstanceOf(
            MockPermissionError,
        );
        await expect(bridge.apis.groupAdmin.muteMember(30001, 20001, 10)).rejects.toBeInstanceOf(
            MockPermissionError,
        );
        await expect(
            bridge.apis.groupAdmin.kickMembers(30001, [20003, 20002], false),
        ).rejects.toBeInstanceOf(MockPermissionError);
        expect(world.member(30001, 20003)).toBeDefined();
        await expect(bridge.apis.groupAdmin.setAdmin(30001, 20003, true)).rejects.toBeInstanceOf(
            MockPermissionError,
        );
    });
});

describe('mock requests', () => {
    it('closes the loop for a group join request handled by the bot', async () => {
        const request = world.addRequest({
            type: 'group_add',
            fromUin: 20006,
            groupId: 30002,
            comment: 'let me in',
        });
        const listed = await bridge.apis.contacts.fetchGroupRequests();

        expect(listed).toEqual([
            expect.objectContaining({
                groupId: 30002,
                sequence: request.sequence,
                eventType: 1,
                state: 1,
                targetUid: 'mock_u_20006',
                comment: 'let me in',
            }),
        ]);
        expect(
            await bridge.apis.contacts.resolveGroupJoinRequest(30002, 'mock_u_20006', 'add'),
        ).toMatchObject({ sequence: request.sequence });

        await bridge.apis.groupAdmin.setAddRequest(30002, request.sequence, 1, true);
        expect(world.member(30002, 20006)?.role).toBe('member');
        expect(world.request(request.flag)?.status).toBe('approved');
        expect(events.pop()).toMatchObject({
            kind: 'group_member_join',
            groupId: 30002,
            userUin: 20006,
            operatorUin: world.botUin,
            joinType: 'approve',
        });
        await expect(
            bridge.apis.groupAdmin.setAddRequest(30002, request.sequence, 1, true),
        ).rejects.toBeInstanceOf(MockNotFoundError);
        await expect(
            bridge.apis.groupAdmin.setAddRequest(30001, 99, 1, true),
        ).rejects.toBeInstanceOf(MockNotFoundError);
    });

    it('lets the bot accept an invitation and a friend request', async () => {
        world.removeMember(30001, world.botUin);
        expect(() =>
            world.addRequest({ type: 'group_invite', fromUin: 99999, groupId: 30001 }),
        ).toThrow(MockNotFoundError);
        const invite = world.addRequest({ type: 'group_invite', fromUin: 20004, groupId: 30001 });
        await bridge.apis.groupAdmin.setAddRequest(30001, invite.sequence, 2, true);
        expect(world.member(30001, world.botUin)).toBeDefined();
        expect(events.pop()).toMatchObject({
            kind: 'group_member_join',
            groupId: 30001,
            userUin: world.botUin,
            invitorUin: 20004,
            joinType: 'invite',
        });

        world.removeMember(30001, world.botUin);
        const declined = world.addRequest({ type: 'group_invite', fromUin: 20004, groupId: 30001 });
        await bridge.apis.groupAdmin.setAddRequest(30001, declined.sequence, 2, false, 'busy');
        expect(world.member(30001, world.botUin)).toBeUndefined();
        expect(world.request(declined.flag)).toMatchObject({
            status: 'rejected',
            resolvedBy: 'bot',
            reason: 'busy',
        });
        world.addMember(30001, world.botUin);

        const friend = world.addRequest({ type: 'friend', fromUin: 20006, comment: 'hi' });
        await bridge.apis.friend.handleRequest(friend.flag, true);
        expect(world.user(20006)?.isFriend).toBe(true);
        expect(events.pop()).toMatchObject({ kind: 'friend_add', userUin: 20006 });

        await expect(bridge.apis.friend.handleRequest('mock-req-404', true)).rejects.toBeInstanceOf(
            MockNotFoundError,
        );
        await expect(bridge.apis.friend.setRemark(20004, 'x')).rejects.toBeInstanceOf(
            MockNotFoundError,
        );
        await bridge.apis.friend.setRemark(20006, 'stranger no more');
        expect(world.user(20006)?.remark).toBe('stranger no more');
        await bridge.apis.friend.delete(20006, true);
        expect(world.user(20006)?.isFriend).toBe(false);
    });
});

describe('mock interaction and profile', () => {
    it('echoes the bot\u2019s pokes, reactions and essence', async () => {
        const apis = bridge.apis.interaction;
        await apis.sendPoke(true, 30002, 20001);
        expect(events.pop()).toMatchObject({
            kind: 'group_poke',
            groupId: 30002,
            userUin: world.botUin,
            targetUin: 20001,
        });
        await apis.sendPoke(false, 20001);
        expect(events.pop()).toMatchObject({
            kind: 'friend_poke',
            peerUin: 20001,
            senderUin: world.botUin,
            targetUin: 20001,
        });

        const receipt = await bridge.apis.message.sendGroup(30002, [
            { type: 'text', text: 'react me' },
        ]);
        events.length = 0;
        await apis.setReaction(30002, receipt.sequence, '128', true);
        expect(events.pop()).toMatchObject({
            kind: 'group_msg_emoji_like',
            groupId: 30002,
            operatorUin: world.botUin,
            operatorUid: `mock_u_${world.botUin}`,
            msgSeq: receipt.sequence,
            emojiId: '128',
            isAdd: true,
        });
        expect(await apis.getEmojiLikes(30002, receipt.sequence, '128')).toEqual({
            users: [{ uin: world.botUin }],
            cookie: '',
            isLast: true,
        });
        await apis.setEssence(30002, receipt.sequence, receipt.random, true);
        expect(events.pop()).toMatchObject({
            kind: 'group_essence',
            groupId: 30002,
            senderUin: world.botUin,
            operatorUin: world.botUin,
            msgSeq: receipt.sequence,
            random: receipt.random,
            set: true,
        });
        await expect(apis.setReaction(30002, 77, '1', true)).rejects.toBeInstanceOf(
            MockNotFoundError,
        );
        await expect(apis.sendLike(20001, 0)).rejects.toBeInstanceOf(MockValidationError);
        await apis.sendLike(20001, 10);
    });

    it('records profile changes and echoes nothing', async () => {
        await bridge.apis.profile.setOnlineStatus(11, 0, 55);
        expect(world.data.botStatus).toMatchObject({ status: 11, extStatus: 0, batteryStatus: 55 });
        await bridge.apis.profile.setProfile('Renamed Bot', 'my note', 1);
        expect(world.bot()).toMatchObject({
            nickname: 'Renamed Bot',
            sign: 'my note',
            sex: 'female',
        });
        expect(bridge.identity.nickname).toBe('Renamed Bot');
        await expect(
            bridge.apis.profile.setProfile(undefined, undefined, 7),
        ).rejects.toBeInstanceOf(MockValidationError);
        await bridge.apis.profile.setInputStatus(20001, 1);
        expect(events).toEqual([]);
        expect(world.conversationEntries('u_20001').at(-1)).toMatchObject({
            kind: 'system',
            text: expect.stringContaining('正在输入'),
        });
    });
});

describe('fault injection at the Api seam', () => {
    it('fails exactly one send, then lets the next through', async () => {
        faults.upsert({
            id: 'once',
            method: 'message.send*',
            enabled: true,
            effect: { type: 'error', message: 'boom' },
            remaining: 1,
        });

        await expect(
            bridge.apis.message.sendGroup(30001, [{ type: 'text', text: 'a' }]),
        ).rejects.toMatchObject({
            name: 'MockFaultError',
            ruleId: 'once',
            message: '[MOCK_FAULT:once] boom',
        });
        await bridge.apis.message.sendGroup(30001, [{ type: 'text', text: 'b' }]);

        expect(faults.get('once')).toMatchObject({ remaining: 0, hits: 1 });
        expect(world.messages.length).toBe(4);
    });

    it('keeps a rule statistics when it is edited or toggled, and stamps fires in seconds', async () => {
        faults.upsert({
            id: 'once',
            method: 'message.send*',
            enabled: true,
            effect: { type: 'error', message: 'boom' },
            remaining: 1,
        });
        await expect(
            bridge.apis.message.sendGroup(30001, [{ type: 'text', text: 'a' }]),
        ).rejects.toMatchObject({ ruleId: 'once' });

        // The route re-sends the current definition with the toggled field.
        faults.upsert({
            id: 'once',
            method: 'message.send*',
            enabled: false,
            effect: { type: 'error', message: 'boom' },
            remaining: 0,
        });
        const edited = faults.get('once');

        expect(edited).toMatchObject({ enabled: false, hits: 1, remaining: 0 });
        expect(edited?.lastFiredAt).toBeGreaterThan(1_700_000_000);
        expect(edited?.lastFiredAt).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    });

    it('delays, rolls dice and honours conversation scope', async () => {
        faults.upsert({
            id: 'slow',
            method: 'message.send*',
            enabled: true,
            effect: { type: 'delay', ms: 40 },
        });
        faults.upsert({
            id: 'g2',
            method: 'message.*',
            enabled: true,
            scope: { kind: 'group', groupId: 30002 },
            effect: { type: 'error', message: 'nope' },
        });
        faults.upsert({
            id: 'lucky',
            method: 'message.sendPrivate',
            enabled: true,
            effect: {
                type: 'probability',
                probability: 1,
                effect: { type: 'error', message: 'tails' },
            },
        });

        const started = Date.now();
        await expect(
            bridge.apis.message.sendGroup(30002, [{ type: 'text', text: 'x' }]),
        ).rejects.toMatchObject({ ruleId: 'g2' });
        expect(Date.now() - started).toBeGreaterThanOrEqual(35);
        await bridge.apis.message.sendGroup(30001, [{ type: 'text', text: 'x' }]);
        await expect(
            bridge.apis.message.sendPrivate(20001, [{ type: 'text', text: 'x' }]),
        ).rejects.toMatchObject({ ruleId: 'lucky' });
        expect(faults.get('slow')?.hits).toBe(3);
    });

    it('validates rules and arms presets on demand', async () => {
        expect(() => faults.upsert({ method: '*' })).toThrow(/id/);
        expect(() =>
            faults.upsert({
                id: 'x',
                method: 'message.sendGroup',
                effect: { type: 'delay', ms: -1 },
            }),
        ).toThrow(/delay.ms/);
        expect(() =>
            faults.upsert({
                id: 'x',
                method: '*',
                effect: { type: 'probability', probability: 0.5 },
            }),
        ).toThrow(/effect.message/);
        expect(faults.trigger('send-fail-once')).toMatchObject({ enabled: true, remaining: 1 });
        await expect(
            bridge.apis.message.sendGroup(30001, [{ type: 'text', text: 'x' }]),
        ).rejects.toMatchObject({ ruleId: 'send-fail-once' });
        await bridge.apis.message.sendGroup(30001, [{ type: 'text', text: 'y' }]);
        expect(() => faults.trigger('missing')).toThrow(/不存在/);
        expect(faults.remove('missing')).toBe(false);
    });
});
