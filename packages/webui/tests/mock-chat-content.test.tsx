import { describe, expect, it } from 'vitest';
import type {
    MockConversation,
    MockEntry,
    MockGroup,
    MockMessage,
    MockUser,
    MockWorld,
} from '../src/lib/api/mock-types';
import {
    botGroupMembership,
    conversationExists,
    conversationFromKey,
    conversationRefLabel,
    entryPreview,
    findEntryByOneBotId,
    findQuotedEntry,
    mentionsBot,
    nextOpenedKey,
    parseMockConversationKey,
    relativeMockTime,
    resolveUinName,
    atNameResolver,
    uinDisplayName,
} from '../src/components/mock/chat/conversation';
import {
    defaultIdentityUin,
    describeIdentity,
    identityOptions,
    roleOverrideLabel,
} from '../src/components/mock/chat/identity';
import {
    buildSimpleContent,
    mentionTargets,
    sendInputFrom,
    splitMentions,
} from '../src/components/mock/chat/simple-content';
import { elementsToCq, escapeCqText } from '../src/components/mock/chat/cq-code';
import {
    elementsToOneBotSegments,
    synthesizeOneBotEvent,
} from '../src/components/mock/chat/onebot-event';
import {
    buildCustomFault,
    describeFaultEffect,
    describeFaultRemaining,
    describeFaultScope,
    faultAppliesTo,
    faultScopeRef,
    suggestFaultId,
} from '../src/components/mock/chat/faults';
import { mergeEntries } from '../src/components/mock/chat/message-stream';
import { describeMute, muteDeadline } from '../src/components/mock/chat/group-panel';
import { parseLikeTimes } from '../src/components/mock/chat/private-panel';
import { segmentForMedia } from '../src/components/mock/chat/composer-area';

const BOT = 1234567890;

const user = (uin: number, nickname: string, extra: Partial<MockUser> = {}): MockUser => ({
    uin,
    nickname,
    remark: '',
    sex: 'unknown',
    age: 0,
    sign: '',
    level: 1,
    isFriend: false,
    isBot: uin === BOT,
    ...extra,
});

const NICKNAMES: Record<number, string> = {
    [BOT]: 'MockBot',
    20001: '张三',
    20002: '李四',
    20006: '路人甲',
};

const member = (uin: number, role: MockGroup['members'][number]['role'], card = '') => ({
    uin,
    nickname: NICKNAMES[uin] ?? `用户${uin}`,
    role,
    card,
    title: '',
    joinTime: 0,
    shutUpUntil: 0,
    muted: false,
    isBot: uin === BOT,
});

const world: MockWorld = {
    version: 1,
    botUin: BOT,
    online: true,
    users: [
        user(BOT, 'MockBot'),
        user(20001, '张三', { isFriend: true }),
        user(20002, '李四', { isFriend: true }),
        user(20006, '路人甲'),
    ],
    groups: [
        {
            groupId: 30001,
            name: '测试群',
            ownerUin: 20001,
            announcement: '',
            description: '',
            remark: '',
            allMutedUntil: 0,
            allMuted: false,
            createTime: 0,
            memberMax: 500,
            members: [
                member(20001, 'owner', '群主张三'),
                member(20002, 'admin'),
                member(BOT, 'member'),
            ],
        },
        {
            groupId: 30002,
            name: 'bot 的群',
            ownerUin: BOT,
            announcement: '',
            description: '',
            remark: '',
            allMutedUntil: 0,
            allMuted: false,
            createTime: 0,
            memberMax: 500,
            members: [member(BOT, 'owner'), member(20001, 'member')],
        },
    ],
    requests: [],
};

const groupConversation: MockConversation = {
    key: 'g_30001',
    kind: 'group',
    groupId: 30001,
    title: '测试群',
    avatarUin: 30001,
    lastN: 3,
    lastTime: 1_700_000_000,
    lastPreview: 'hello',
    messageCount: 2,
    unread: 0,
};

const privateConversation: MockConversation = {
    key: 'u_20001',
    kind: 'private',
    peerUin: 20001,
    title: '张三',
    avatarUin: 20001,
    lastN: 0,
    lastTime: 0,
    lastPreview: '暂无消息',
    messageCount: 0,
    unread: 0,
};

const message = (overrides: Partial<MockMessage>): MockMessage => ({
    kind: 'message',
    id: 'm1',
    n: 1,
    scope: 'group',
    conversationKey: 'g_30001',
    groupId: 30001,
    authorUin: 20001,
    author: { nickname: '张三', card: '', role: 'owner' },
    isBot: false,
    time: 1_700_000_000,
    msgSeq: 7,
    msgId: 42,
    onebotMessageId: -123456,
    elements: [{ type: 'text', text: 'hello' }],
    recalled: false,
    reactions: [],
    essence: false,
    ...overrides,
});

describe('simple composer content builder', () => {
    const mentions = mentionTargets(world, parseMockConversationKey('g_30001'));

    it('sends plain text as a literal string', () => {
        expect(buildSimpleContent({ text: '  你好，世界  ', autoEscape: false, mentions })).toEqual(
            {
                kind: 'text',
                content: '  你好，世界  ',
                autoEscape: false,
            },
        );
    });

    it('turns inline @昵称 into at segments and keeps the surrounding text', () => {
        const content = buildSimpleContent({
            text: '@群主张三 你好 @MockBot @全体成员',
            autoEscape: false,
            mentions,
        });

        expect(content).toEqual({
            kind: 'segments',
            content: [
                { type: 'at', data: { qq: '20001' } },
                { type: 'text', data: { text: ' 你好 ' } },
                { type: 'at', data: { qq: String(BOT) } },
                { type: 'text', data: { text: ' ' } },
                { type: 'at', data: { qq: 'all' } },
            ],
        });
    });

    it('passes a pasted OneBot segment array through untouched', () => {
        const segments = [
            { type: 'text', data: { text: '[CQ:face,id=1] 不是 CQ 码' } },
            { type: 'face', data: { id: 14 } },
            { type: 'image', data: { file: 'mock://media/abc' } },
        ];
        const content = buildSimpleContent({
            text: JSON.stringify(segments),
            autoEscape: false,
            mentions,
        });

        expect(content).toEqual({ kind: 'segments', content: segments });
    });

    it('passes a CQ-code string through raw for the backend to parse', () => {
        const text = 'hi [CQ:at,qq=all] [CQ:face,id=4]';
        expect(buildSimpleContent({ text, autoEscape: false, mentions })).toEqual({
            kind: 'cq',
            content: text,
        });
    });

    it('sends the text literally when 按原文发送 is checked', () => {
        expect(
            buildSimpleContent({
                text: '[CQ:at,qq=all] @群主张三',
                autoEscape: true,
                mentions,
            }),
        ).toEqual({ kind: 'text', content: '[CQ:at,qq=all] @群主张三', autoEscape: true });
    });

    it('refuses a JSON array that is not a segment array instead of guessing', () => {
        const content = buildSimpleContent({ text: '[1, 2, 3]', autoEscape: false, mentions });

        expect(content.kind).toBe('invalid');

        if (content.kind === 'invalid') {
            expect(content.error).toContain('段数组');
        }

        expect(buildSimpleContent({ text: '[]', autoEscape: false, mentions }).kind).toBe(
            'invalid',
        );
        expect(buildSimpleContent({ text: '[{"type":1}]', autoEscape: false, mentions }).kind).toBe(
            'invalid',
        );
    });

    it('treats text that merely starts with [ as literal text', () => {
        expect(buildSimpleContent({ text: '[图片]', autoEscape: false, mentions })).toEqual({
            kind: 'text',
            content: '[图片]',
            autoEscape: false,
        });
    });

    it('reports whitespace-only input as empty', () => {
        expect(buildSimpleContent({ text: ' \n ', autoEscape: false, mentions })).toEqual({
            kind: 'empty',
        });
    });

    it('builds the wire body and drops the role override outside groups', () => {
        const base = { authorUin: 20001, replyTo: 'm0', senderRole: 'admin' as const };
        expect(sendInputFrom({ kind: 'cq', content: '[CQ:face,id=1]' }, base)).toEqual({
            ...base,
            content: '[CQ:face,id=1]',
        });
        expect(sendInputFrom({ kind: 'empty' }, base)).toBeNull();
    });
});

describe('inline mention matching', () => {
    const targets = [
        { uin: 20001, name: '张三' },
        { uin: 20002, name: '张三丰' },
        { uin: BOT, name: 'MockBot' },
    ];

    it('prefers the longest name at the same position', () => {
        expect(splitMentions('@张三丰 你好', targets)).toEqual([
            { kind: 'at', uin: 20002, name: '张三丰' },
            { kind: 'text', text: ' 你好' },
        ]);
    });

    it('leaves a name glued to other letters alone', () => {
        expect(splitMentions('@张三你好', targets)).toEqual([{ kind: 'text', text: '@张三你好' }]);
        expect(splitMentions('a@MockBot.com', targets)).toEqual([
            { kind: 'text', text: 'a@MockBot.com' },
        ]);
    });

    it('matches after punctuation and at the very start', () => {
        expect(splitMentions('（@张三）', targets)).toEqual([
            { kind: 'text', text: '（' },
            { kind: 'at', uin: 20001, name: '张三' },
            { kind: 'text', text: '）' },
        ]);
    });

    it('collects member cards, nicknames and the bot nickname as targets', () => {
        const names = mentionTargets(world, parseMockConversationKey('g_30001')).map((t) => t.name);

        expect(names).toContain('群主张三');
        expect(names).toContain('张三');
        expect(names).toContain('MockBot');
        // The bot's member row carries its nickname too, but never twice.
        expect(names.filter((name) => name === 'MockBot')).toHaveLength(1);
        // Outside any group only the bot can be mentioned (private chats).
        expect(mentionTargets(world, null)).toEqual([{ uin: BOT, name: 'MockBot' }]);
    });
});

describe('CQ-code builder', () => {
    it('escapes text the way the OneBot layer does', () => {
        expect(escapeCqText('a&b[c],d')).toBe('a&amp;b&#91;c&#93;&#44;d');
    });

    it('serialises the common elements', () => {
        expect(
            elementsToCq([
                { type: 'text', text: 'hi [x], y' },
                { type: 'at', targetUin: 0, uid: 'all', text: '@全体成员 ' },
                { type: 'at', targetUin: 20001, uid: 'u1', text: '@张三 ' },
                { type: 'face', faceId: 4 },
                { type: 'image', imageUrl: 'mock://media/abc' },
                { type: 'record', url: 'https://example.test/a.silk' },
                { type: 'reply', replyMessageId: -99 },
                { type: 'json', text: '{"app":1}' },
                { type: 'poke', subType: 1 },
            ]),
        ).toBe(
            'hi &#91;x&#93;&#44; y[CQ:at,qq=all][CQ:at,qq=20001][CQ:face,id=4][CQ:image,file=/mock-media/abc][CQ:record,file=https://example.test/a.silk][CQ:reply,id=-99][CQ:json,data={"app":1}][CQ:poke,type=1]',
        );
    });

    it('keeps unknown element types as bare codes', () => {
        expect(elementsToCq([{ type: 'inline_keyboard', rows: [] }])).toBe('[CQ:inline_keyboard]');
    });
});

describe('synthesized OneBot event', () => {
    it('mirrors the group message envelope', () => {
        const entry = message({
            elements: [
                { type: 'at', targetUin: BOT, uid: 'u', text: '@MockBot ' },
                { type: 'text', text: '看这个' },
                { type: 'face', faceId: 4 },
                { type: 'reply', replyMessageId: 55 },
                { type: 'image', imageUrl: 'mock://media/abc', subType: 0 },
            ],
        });
        const event = synthesizeOneBotEvent(entry, {
            botUin: BOT,
            groupName: '测试群',
            mediaBase: 'http://127.0.0.1:5099',
        });

        expect(event).toMatchObject({
            time: 1_700_000_000,
            self_id: BOT,
            post_type: 'message',
            message_type: 'group',
            sub_type: 'normal',
            message_id: -123456,
            message_seq: 7,
            group_id: 30001,
            group_name: '测试群',
            user_id: 20001,
            font: 0,
            anonymous: null,
            sender: {
                user_id: 20001,
                nickname: '张三',
                card: '',
                role: 'owner',
                sex: 'unknown',
                age: 0,
            },
        });
        expect(event.message).toEqual([
            { type: 'at', data: { qq: String(BOT) } },
            { type: 'text', data: { text: '看这个' } },
            { type: 'face', data: { id: '4' } },
            { type: 'reply', data: { id: '55' } },
            {
                type: 'image',
                data: {
                    url: 'http://127.0.0.1:5099/mock-media/abc',
                    file: 'mock://media/abc',
                    sub_type: 0,
                    summary: '',
                },
            },
        ]);
        expect(event.raw_message).toBe(
            '[CQ:at,qq=1234567890]看这个[CQ:face,id=4][CQ:reply,id=55][CQ:image,file=/mock-media/abc]',
        );
    });

    it("labels the bot's own private message as message_sent with the peer as target", () => {
        const event = synthesizeOneBotEvent(
            message({
                scope: 'private',
                conversationKey: 'u_20001',
                groupId: undefined,
                peerUin: 20001,
                authorUin: BOT,
                author: { nickname: 'MockBot', card: '' },
                isBot: true,
                elements: [{ type: 'text', text: 'pong' }],
            }),
            { botUin: BOT },
        );

        expect(event.post_type).toBe('message_sent');
        expect(event.message_type).toBe('private');
        expect(event.sub_type).toBe('friend');
        expect(event.target_id).toBe(20001);
        expect(event).not.toHaveProperty('group_id');
        expect(event.sender).toEqual({ user_id: BOT, nickname: 'MockBot', sex: 'unknown', age: 0 });
    });

    it('carries the source group on a temp message sender', () => {
        const event = synthesizeOneBotEvent(
            message({
                scope: 'temp',
                conversationKey: 't_20001_30001',
                peerUin: 20001,
                authorUin: 20001,
            }),
            { botUin: BOT },
        );

        expect(event.sub_type).toBe('group');
        expect(event.sender.group_id).toBe(30001);
    });

    it('turns unknown elements into empty segments rather than dropping them', () => {
        expect(elementsToOneBotSegments([{ type: 'inline_keyboard', rows: [] }])).toEqual([
            { type: 'inline_keyboard', data: {} },
        ]);
    });
});

describe('identity options', () => {
    it('lists group members first, then other users flagged as non-members, never the bot', () => {
        const options = identityOptions(groupConversation, world);

        expect(options).toEqual([
            { uin: 20001, name: '群主张三', member: true, role: 'owner' },
            { uin: 20002, name: '李四', member: true, role: 'admin' },
            { uin: 20006, name: '路人甲', member: false, role: null },
        ]);
        expect(defaultIdentityUin(groupConversation, world)).toBe(20001);
    });

    it('is fixed to the peer in private and temp chats', () => {
        expect(identityOptions(privateConversation, world)).toEqual([]);
        expect(defaultIdentityUin(privateConversation, world)).toBe(20001);
        expect(
            defaultIdentityUin(
                {
                    ...privateConversation,
                    key: 't_20006_30001',
                    kind: 'temp',
                    groupId: 30001,
                    peerUin: 20006,
                },
                world,
            ),
        ).toBe(20006);
    });

    it('returns nothing before the world loads', () => {
        expect(identityOptions(groupConversation, null)).toEqual([]);
        expect(defaultIdentityUin(groupConversation, null)).toBeNull();
    });
});

describe('conversation keys and highlight lookup', () => {
    it('parses the three key shapes', () => {
        expect(parseMockConversationKey('g_30001')).toEqual({ kind: 'group', groupId: 30001 });
        expect(parseMockConversationKey('u_20001')).toEqual({ kind: 'private', peerUin: 20001 });
        expect(parseMockConversationKey('t_20001_30001')).toEqual({
            kind: 'temp',
            peerUin: 20001,
            groupId: 30001,
        });
        expect(parseMockConversationKey('u_20001_30001')).toBeNull();
        expect(parseMockConversationKey('abc')).toBeNull();
    });

    it('finds the entry a highlight points at, ignoring system lines', () => {
        const entries: MockEntry[] = [
            {
                kind: 'system',
                id: 's1',
                n: 0,
                scope: 'group',
                conversationKey: 'g_30001',
                time: 0,
                text: 'x',
            },
            message({ id: 'm1', onebotMessageId: 5 }),
            message({ id: 'm2', n: 2, onebotMessageId: -7 }),
        ];

        expect(findEntryByOneBotId(entries, -7)?.id).toBe('m2');
        expect(findEntryByOneBotId(entries, 5)?.id).toBe('m1');
        expect(findEntryByOneBotId(entries, 6)).toBeNull();
    });

    it('merges optimistic sends into the stored page in order', () => {
        const a = message({ id: 'a', n: 1 });
        const b = message({ id: 'b', n: 3 });
        const local = message({ id: 'c', n: 2 });

        expect(
            mergeEntries(
                [a, b],
                [
                    local,
                    message({ id: 'b', n: 3 }),
                    message({ id: 'z', n: 2, conversationKey: 'u_20001' }),
                ],
                'g_30001',
            ).map((e) => e.id),
        ).toEqual(['a', 'c', 'b']);
        expect(mergeEntries([a], [], 'g_30001')).toEqual([a]);
    });
});

describe('fault rules', () => {
    const ref = parseMockConversationKey('g_30001');

    it('builds a rule scoped to the conversation', () => {
        const rule = buildCustomFault(
            {
                id: 'custom-1',
                name: '群发送失败一次',
                method: 'message.send*',
                effectType: 'error',
                message: 'boom',
                ms: '',
                probability: '',
                remaining: '1',
            },
            ref,
        );

        expect(rule).toEqual({
            id: 'custom-1',
            name: '群发送失败一次',
            enabled: true,
            method: 'message.send*',
            scope: { kind: 'group', groupId: 30001 },
            effect: { type: 'error', message: 'boom' },
            remaining: 1,
            hits: 0,
        });
    });

    it('validates the form fields with a Chinese reason', () => {
        const base = {
            id: 'custom-1',
            name: '',
            method: 'message.send*',
            effectType: 'delay' as const,
            message: '',
            ms: '500',
            probability: '',
            remaining: '',
        };

        expect(() => buildCustomFault({ ...base, ms: '999999' }, ref)).toThrow(/延迟/);
        expect(() =>
            buildCustomFault(
                { ...base, effectType: 'probability', probability: '2', message: 'boom' },
                ref,
            ),
        ).toThrow(/概率/);
        expect(() => buildCustomFault({ ...base, effectType: 'error', message: ' ' }, ref)).toThrow(
            /错误信息/,
        );
        expect(() => buildCustomFault({ ...base, method: 'bad method' }, ref)).toThrow(/方法/);
        expect(() => buildCustomFault({ ...base, id: 'bad id!' }, ref)).toThrow(/id/);
        expect(() => buildCustomFault({ ...base, remaining: '-1' }, ref)).toThrow(/剩余次数/);
    });

    it('matches a rule to the conversations it applies to', () => {
        const scoped = buildCustomFault(
            {
                id: 'c',
                name: '',
                method: '*',
                effectType: 'error',
                message: 'x',
                ms: '',
                probability: '',
                remaining: '',
            },
            ref,
        );

        expect(faultAppliesTo(scoped, ref)).toBe(true);
        expect(faultAppliesTo(scoped, parseMockConversationKey('g_30002'))).toBe(false);
        expect(faultAppliesTo(scoped, parseMockConversationKey('u_20001'))).toBe(false);
        expect(
            faultAppliesTo({ ...scoped, scope: undefined }, parseMockConversationKey('u_20001')),
        ).toBe(true);
    });

    it('suggests an unused custom id', () => {
        expect(suggestFaultId(new Set(['custom-1', 'custom-2']))).toBe('custom-3');
    });

    it('describes scope, effect and remaining count for the panel', () => {
        expect(describeFaultEffect({ type: 'delay', ms: 2000 })).toBe('延迟 2000 毫秒');
        expect(
            describeFaultEffect({
                type: 'probability',
                probability: 0.3,
                effect: { type: 'error', message: 'x' },
            }),
        ).toBe('30% 概率抛出：x');
        expect(
            describeFaultScope({
                id: 'a',
                name: '',
                enabled: true,
                method: '*',
                effect: { type: 'error', message: 'x' },
                hits: 0,
            }),
        ).toBe('所有会话');
        const scoped = buildCustomFault(
            {
                id: 'c',
                name: '',
                method: '*',
                effectType: 'error',
                message: 'x',
                ms: '',
                probability: '',
                remaining: '',
            },
            parseMockConversationKey('u_20001'),
        );
        expect(describeFaultScope(scoped)).toBe('仅 私聊 20001');
        expect(faultScopeRef(scoped.scope!)).toEqual({ kind: 'private', peerUin: 20001 });
        expect(faultScopeRef({ kind: 'group' })).toBeNull();
        expect(describeFaultRemaining(scoped)).toBe('不限次数');
        expect(describeFaultRemaining({ ...scoped, remaining: 0 })).toBe('剩余 0 次');
    });
});

describe('deep-link open decision', () => {
    it('opens the key the URL names once, including on the first render', () => {
        // Mount: the state already shows g_30001, but nothing has been opened yet.
        expect(nextOpenedKey('g_30001', null)).toBe('g_30001');
        // After the open, the same URL must not reload the conversation.
        expect(nextOpenedKey('g_30001', 'g_30001')).toBeNull();
        // A list click opens before the URL follows, so the follow-up is a no-op.
        expect(nextOpenedKey('g_30002', 'g_30002')).toBeNull();
        // Back/forward to another key opens it.
        expect(nextOpenedKey('g_30002', 'g_30001')).toBe('g_30002');
        expect(nextOpenedKey(undefined, 'g_30001')).toBeNull();
    });

    it('synthesizes a list row for a key with no messages', () => {
        expect(conversationFromKey('u_20006')).toMatchObject({
            key: 'u_20006',
            kind: 'private',
            peerUin: 20006,
            avatarUin: 20006,
        });
        expect(conversationFromKey('t_20006_30001')).toMatchObject({
            kind: 'temp',
            peerUin: 20006,
            groupId: 30001,
        });
        expect(conversationFromKey('nope')).toBeNull();
        expect(conversationRefLabel({ kind: 'temp', peerUin: 20006, groupId: 30001 })).toBe(
            '20006 的临时会话（群 30001）',
        );
    });

    it('decides whether a deep-linked conversation exists', () => {
        const list = [groupConversation];

        expect(conversationExists('g_30001', list, null)).toBe('yes');
        expect(conversationExists('g_30002', [], null)).toBe('unknown');
        expect(conversationExists('g_30002', [], world)).toBe('yes');
        expect(conversationExists('u_20006', [], world)).toBe('yes');
        expect(conversationExists('g_99999', list, world)).toBe('no');
        expect(conversationExists('not-a-key', list, world)).toBe('no');
    });
});

describe('group and identity helpers', () => {
    it('reports whether the bot can send into a group', () => {
        expect(botGroupMembership(30001, world)).toBe('member');
        expect(botGroupMembership(30009, world)).toBe('absent');
        expect(botGroupMembership(30009, null)).toBe('unknown');
        expect(botGroupMembership(undefined, world)).toBe('unknown');

        const withoutBot: MockWorld = {
            ...world,
            groups: world.groups.map((group) => ({
                ...group,
                members: group.members.filter((m) => !m.isBot),
            })),
        };
        expect(botGroupMembership(30001, withoutBot)).toBe('absent');
    });

    it('names a uin by card, then nickname, then number', () => {
        expect(uinDisplayName(world, 30001, 20001)).toBe('群主张三');
        expect(uinDisplayName(world, 30001, 20002)).toBe('李四');
        expect(uinDisplayName(world, undefined, 20002)).toBe('李四');
        expect(uinDisplayName(world, 30001, 77777)).toBe('77777');
    });

    it('resolves at names for the element view: card, nickname, remark, then nothing', () => {
        expect(atNameResolver(world, 30001)(20001)).toBe('群主张三');
        expect(atNameResolver(world, undefined)(20001)).toBe('张三');
        expect(atNameResolver(null, undefined)(20001)).toBeUndefined();
        expect(atNameResolver(world, 30001)(77777)).toBeUndefined();
        expect(resolveUinName(world, undefined, 77777)).toBeUndefined();

        const remarked: MockWorld = {
            ...world,
            users: world.users.map((entry) =>
                entry.uin === 20002 ? { ...entry, nickname: '', remark: '备注李四' } : entry,
            ),
        };
        expect(atNameResolver(remarked, undefined)(20002)).toBe('备注李四');
    });

    it('describes the speaking identity and the role override', () => {
        expect(describeIdentity(20002, groupConversation, world, 'none')).toEqual({
            name: '李四',
            roleText: '管理员',
            avatar: '/mock-avatar/20002',
        });
        expect(describeIdentity(20006, groupConversation, world, 'none').roleText).toBe('不是成员');
        expect(describeIdentity(20002, groupConversation, world, 'member').roleText).toBe('成员');
        expect(describeIdentity(20001, privateConversation, world, 'none').roleText).toBe('');
        expect(roleOverrideLabel('admin')).toBe('管理员');
        expect(roleOverrideLabel('none')).toBe('不覆盖');
    });

    it('maps a mute preset to the deadline the API expects', () => {
        const now = 1_700_000_000;

        expect(muteDeadline('60', now)).toBe(now + 60);
        expect(muteDeadline('86400', now)).toBe(now + 86400);
        expect(muteDeadline('permanent', now)).toBe(4294967295);
        expect(muteDeadline('unknown-preset', now)).toBe(4294967295);
    });

    it('describes a member mute', () => {
        expect(describeMute({ muted: false, shutUpUntil: 0 })).toBeNull();
        expect(describeMute({ muted: true, shutUpUntil: 4294967295 })).toBe('永久禁言');
        expect(describeMute({ muted: true, shutUpUntil: 1_700_000_000 })).toMatch(
            /^禁言至 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/,
        );
    });

    it('validates the profile-like count and picks a segment kind for uploads', () => {
        expect(parseLikeTimes('10')).toBe(10);
        expect(parseLikeTimes('0')).toContain('1～20');
        expect(parseLikeTimes('21')).toContain('1～20');
        expect(parseLikeTimes('2.5')).toContain('1～20');
        expect(
            segmentForMedia({
                id: 'a',
                fileName: 'x.png',
                mime: 'image/png',
                size: 1,
                url: '/mock-media/a',
                source: 'mock://media/a',
            }),
        ).toEqual({
            kind: 'image',
            name: 'x.png',
        });
        expect(
            segmentForMedia({
                id: 'a',
                fileName: 'x.silk',
                mime: 'audio/silk',
                size: 1,
                url: '/mock-media/a',
                source: 'mock://media/a',
            }).kind,
        ).toBe('record');
        expect(
            segmentForMedia({
                id: 'a',
                fileName: 'x.mp4',
                mime: 'video/mp4',
                size: 1,
                url: '/mock-media/a',
                source: 'mock://media/a',
            }).kind,
        ).toBe('video');
        expect(
            segmentForMedia({
                id: 'a',
                fileName: 'x.zip',
                mime: 'application/zip',
                size: 1,
                url: '/mock-media/a',
                source: 'mock://media/a',
            }).kind,
        ).toBe('file');
    });
});

describe('entry helpers', () => {
    it('detects bot mentions, quotes and previews', () => {
        const quoted = message({
            id: 'q',
            onebotMessageId: 55,
            elements: [{ type: 'text', text: '原文' }],
        });
        const reply = message({
            id: 'r',
            elements: [
                { type: 'reply', replyMessageId: 55 },
                { type: 'at', targetUin: BOT, uid: 'u', text: '@MockBot ' },
            ],
        });

        expect(mentionsBot(reply, BOT)).toBe(true);
        expect(mentionsBot(quoted, BOT)).toBe(false);
        expect(findQuotedEntry(reply.elements, [quoted, reply])?.id).toBe('q');
        expect(findQuotedEntry(reply.elements, [reply])).toBeNull();
        expect(entryPreview(quoted)).toBe('原文');
        expect(
            entryPreview({
                kind: 'system',
                id: 's',
                n: 0,
                scope: 'group',
                conversationKey: 'g_30001',
                time: 0,
                text: '系统',
            }),
        ).toBe('系统');
    });

    it('formats relative time without depending on the wall clock', () => {
        const now = Date.UTC(2026, 0, 15, 12, 0, 0);
        const at = (secondsAgo: number) => now / 1000 - secondsAgo;

        expect(relativeMockTime(0, now)).toBe('');
        expect(relativeMockTime(at(10), now)).toBe('刚刚');
        expect(relativeMockTime(at(600), now)).toBe('10 分钟前');
        // Just over an hour ago is past the relative branch and still "today" in every time zone.
        expect(relativeMockTime(at(3700), now)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
        const twoDaysAgo = new Date(now - 2 * 24 * 3600 * 1000);
        const expectedDate = `${twoDaysAgo.getFullYear()}-${String(twoDaysAgo.getMonth() + 1).padStart(2, '0')}-${String(twoDaysAgo.getDate()).padStart(2, '0')}`;
        expect(relativeMockTime(at(2 * 24 * 3600), now)).toBe(expectedDate);
    });
});
