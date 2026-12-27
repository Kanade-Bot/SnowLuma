import { describe, expect, it } from 'vitest';
import {
    BOUNDARY_CASES,
    boundaryInput,
    COMMAND_LIKE_MESSAGE,
    containsEmoji,
    CQ_LITERAL,
    EMOJI_MESSAGE,
    EMOJI_NICKNAME,
    EMOJI_UIN_BASE,
    firstFreeUin,
    longBoundaryText,
    LONG_TEXT_LENGTH,
    pickEmojiAuthor,
    pureAtSegments,
    SPACE_MESSAGE,
} from '../src/components/mock/events/boundary-cases';
import type { MockGroup, MockMember, MockUser } from '../src/lib/api/mock-types';

const BOT_UIN = 1234567890;

function user(uin: number, nickname: string): MockUser {
    return {
        uin,
        nickname,
        remark: '',
        sex: 'unknown',
        age: 0,
        sign: '',
        level: 1,
        isFriend: false,
        isBot: uin === BOT_UIN,
    };
}

function member(uin: number, role: MockMember['role']): MockMember {
    return {
        uin,
        nickname: '',
        role,
        card: '',
        title: '',
        joinTime: 0,
        shutUpUntil: 0,
        muted: false,
        isBot: uin === BOT_UIN,
    };
}

const users = [user(BOT_UIN, 'MockBot'), user(20001, '夜雨声烦'), user(20003, 'Luna')];
const groups: MockGroup[] = [
    {
        groupId: 30001,
        name: '摸鱼研究所',
        ownerUin: 20001,
        announcement: '',
        description: '',
        remark: '',
        allMutedUntil: 0,
        allMuted: false,
        createTime: 0,
        memberMax: 200,
        members: [member(20001, 'owner'), member(BOT_UIN, 'member'), member(20003, 'member')],
    },
];

describe('boundary case catalogue', () => {
    it('lists the six cases from the design doc', () => {
        expect(BOUNDARY_CASES.map((entry) => entry.id)).toEqual([
            'long',
            'at',
            'space',
            'emoji',
            'cq',
            'command',
        ]);

        for (const entry of BOUNDARY_CASES) {
            expect(entry.label).not.toBe('');
            expect(entry.description).not.toBe('');
        }
    });

    it('builds an input for every case', () => {
        for (const entry of BOUNDARY_CASES) {
            expect(boundaryInput(entry.id, { botUin: BOT_UIN, authorUin: 20001 }).authorUin).toBe(
                20001,
            );
        }
    });
});

describe('longBoundaryText', () => {
    it('is exactly 4000 characters of mixed CJK and Latin text', () => {
        const text = longBoundaryText();

        expect(text).toHaveLength(LONG_TEXT_LENGTH);
        expect(/\p{Script=Han}/u.test(text)).toBe(true);
        expect(/[A-Za-z]/.test(text)).toBe(true);
        expect(text).not.toContain('[CQ:');
    });

    it('honours other lengths exactly', () => {
        expect(longBoundaryText(1)).toHaveLength(1);
        expect(longBoundaryText(37)).toHaveLength(37);
        expect(longBoundaryText(9000)).toHaveLength(9000);
        expect(longBoundaryText(9000).startsWith(longBoundaryText())).toBe(true);
    });
});

describe('boundary inputs', () => {
    const context = { botUin: BOT_UIN, authorUin: 20001 };

    it('is a single at segment for the bot and nothing else', () => {
        expect(pureAtSegments(BOT_UIN)).toEqual([{ type: 'at', data: { qq: String(BOT_UIN) } }]);
        expect(boundaryInput('at', context)).toEqual({
            authorUin: 20001,
            content: [{ type: 'at', data: { qq: String(BOT_UIN) } }],
        });
        expect('autoEscape' in boundaryInput('at', context)).toBe(false);
    });

    it('sends a lone space as literal text', () => {
        expect(SPACE_MESSAGE).toBe(' ');
        expect(boundaryInput('space', context)).toEqual({
            authorUin: 20001,
            content: ' ',
            autoEscape: true,
        });
    });

    it('sends CQ codes as literal text so the bot sees them verbatim', () => {
        expect(CQ_LITERAL).toBe('[CQ:face,id=14][CQ:image,file=x.png]');
        expect(boundaryInput('cq', context)).toEqual({
            authorUin: 20001,
            content: CQ_LITERAL,
            autoEscape: true,
        });
    });

    it('sends a command-looking message as ordinary text (no escaping needed)', () => {
        expect(COMMAND_LIKE_MESSAGE.startsWith('/help ')).toBe(true);
        expect(boundaryInput('command', context)).toEqual({
            authorUin: 20001,
            content: COMMAND_LIKE_MESSAGE,
        });
    });

    it('speaks as the given author for the emoji case', () => {
        expect(boundaryInput('emoji', { botUin: BOT_UIN, authorUin: 21000 })).toEqual({
            authorUin: 21000,
            content: EMOJI_MESSAGE,
        });
    });
});

describe('emoji nickname detection', () => {
    it('recognises pictographic characters', () => {
        expect(containsEmoji('🦊 小狐狸🦊')).toBe(true);
        expect(containsEmoji('gz ui designer ✨')).toBe(true);
        expect(containsEmoji('夜雨声烦')).toBe(false);
        expect(containsEmoji('Luna')).toBe(false);
        expect(containsEmoji(' coding & coffee ')).toBe(false);
    });

    it('finds the first free id at or above the generated band', () => {
        expect(firstFreeUin([])).toBe(EMOJI_UIN_BASE);
        expect(
            firstFreeUin([{ uin: EMOJI_UIN_BASE }, { uin: EMOJI_UIN_BASE + 1 }, { uin: 20001 }]),
        ).toBe(EMOJI_UIN_BASE + 2);
        expect(firstFreeUin([{ uin: 21000 }], 30000)).toBe(30000);
    });
});

describe('pickEmojiAuthor', () => {
    it('creates the emoji user when no group member has an emoji nickname', () => {
        const pick = pickEmojiAuthor(users, { kind: 'group', groupId: 30001 }, groups);

        expect(pick).toEqual({ kind: 'create', uin: EMOJI_UIN_BASE, nickname: EMOJI_NICKNAME });
    });

    it('reuses a member whose nickname already has an emoji', () => {
        const withEmoji = user(20003, '🐱 Luna');
        const world = [user(BOT_UIN, 'MockBot'), user(20001, '夜雨声烦'), withEmoji];
        const pick = pickEmojiAuthor(world, { kind: 'group', groupId: 30001 }, groups);

        expect(pick).toEqual({ kind: 'existing', uin: 20003, nickname: '🐱 Luna' });
    });

    it('never picks the bot even when its nickname has an emoji', () => {
        const world = [user(BOT_UIN, '🤖 MockBot'), user(20001, '夜雨声烦')];
        const pick = pickEmojiAuthor(world, { kind: 'group', groupId: 30001 }, groups);

        expect(pick.kind).toBe('create');
        expect(pick.uin).toBeGreaterThanOrEqual(EMOJI_UIN_BASE);
    });

    it('skips ids that are already taken', () => {
        const world = [
            ...users,
            user(EMOJI_UIN_BASE, '已占用'),
            user(EMOJI_UIN_BASE + 1, '也占了'),
        ];
        const pick = pickEmojiAuthor(world, { kind: 'group', groupId: 30001 }, groups);

        expect(pick).toEqual({ kind: 'create', uin: EMOJI_UIN_BASE + 2, nickname: EMOJI_NICKNAME });
    });

    it('uses the peer of a private conversation, or creates someone for it', () => {
        expect(pickEmojiAuthor(users, { kind: 'private', peerUin: 20003 }, groups)).toEqual({
            kind: 'create',
            uin: EMOJI_UIN_BASE,
            nickname: EMOJI_NICKNAME,
        });

        const world = [user(20003, 'Luna 🌙'), user(20001, '夜雨声烦')];
        expect(pickEmojiAuthor(world, { kind: 'private', peerUin: 20003 }, groups)).toEqual({
            kind: 'existing',
            uin: 20003,
            nickname: 'Luna 🌙',
        });
        expect(pickEmojiAuthor(world, { kind: 'private', peerUin: 20001 }, groups).kind).toBe(
            'create',
        );
    });

    it('treats a temporary session like a private one with the peer', () => {
        const pick = pickEmojiAuthor(
            users,
            { kind: 'temp', peerUin: 20003, groupId: 30001 },
            groups,
        );

        expect(pick.kind).toBe('create');
    });
});
