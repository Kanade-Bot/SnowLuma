import { describe, expect, it } from 'vitest';
import {
    botRoleLabel,
    describeMute,
    filterUsers,
    groupMembershipCounts,
    isMockUin,
    isMuted,
    memberDisplay,
    MUTE_PERMANENT,
    ownedGroupIds,
    parseUin,
    userDisplay,
    userPickerOptions,
} from '../src/components/mock/contacts/shared';
import {
    requestActorCandidates,
    requestGateHint,
    requestGroupCandidates,
} from '../src/components/mock/contacts/request-options';
import type { MockGroup, MockMember, MockUser } from '../src/lib/api/mock-types';

const BOT_UIN = 1234567890;

function user(uin: number, nickname: string, extra: Partial<MockUser> = {}): MockUser {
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
        ...extra,
    };
}

function member(
    uin: number,
    role: MockMember['role'],
    extra: Partial<MockMember> = {},
): MockMember {
    return {
        uin,
        nickname: '',
        role,
        card: '',
        title: '',
        joinTime: 1767225600,
        shutUpUntil: 0,
        muted: false,
        isBot: uin === BOT_UIN,
        ...extra,
    };
}

function group(
    groupId: number,
    name: string,
    ownerUin: number,
    members: MockMember[],
    extra: Partial<MockGroup> = {},
): MockGroup {
    return {
        groupId,
        name,
        ownerUin,
        announcement: '',
        description: '',
        remark: '',
        allMutedUntil: 0,
        allMuted: false,
        createTime: 1767225600,
        memberMax: 200,
        members,
        ...extra,
    };
}

const NOW = 1_800_000_000;

describe('mock uin validation', () => {
    it('accepts 5 to 10 digit numbers within uint32', () => {
        expect(isMockUin('10000')).toBe(true);
        expect(isMockUin('1234567890')).toBe(true);
        expect(isMockUin('4294967295')).toBe(true);
        expect(parseUin('20001')).toBe(20001);
    });

    it('rejects everything the backend rejects', () => {
        expect(isMockUin('9999')).toBe(false);
        expect(isMockUin('12345678901')).toBe(false);
        expect(isMockUin('4294967296')).toBe(false);
        expect(isMockUin('01234')).toBe(false);
        expect(isMockUin('20001a')).toBe(false);
        expect(isMockUin('')).toBe(false);
        expect(parseUin('1')).toBeNull();
    });
});

describe('display helpers', () => {
    it('prefers the remark and the group card', () => {
        expect(userDisplay(user(20001, '夜雨', { remark: '老板' }))).toBe('老板');
        expect(userDisplay(user(20001, '夜雨'))).toBe('夜雨');
        expect(memberDisplay(member(20003, 'member', { nickname: 'Luna', card: '月亮' }))).toBe(
            '月亮',
        );
        expect(memberDisplay(member(20003, 'member', { nickname: 'Luna' }))).toBe('Luna');
        expect(memberDisplay(member(20003, 'member'))).toBe('20003');
    });

    it('builds picker options keyed by uin', () => {
        expect(userPickerOptions([user(20001, '夜雨', { remark: '老板' })])).toEqual([
            { value: '20001', label: '老板', sub: '20001', avatar: '/mock-avatar/20001' },
        ]);
    });
});

describe('filterUsers', () => {
    const users = [
        user(20001, '夜雨声烦', { remark: '老板' }),
        user(20002, '青衫客'),
        user(20003, 'Luna'),
    ];

    it('matches nickname, remark and uin case-insensitively', () => {
        expect(filterUsers(users, '夜雨').map((entry) => entry.uin)).toEqual([20001]);
        expect(filterUsers(users, '老板').map((entry) => entry.uin)).toEqual([20001]);
        expect(filterUsers(users, 'luna').map((entry) => entry.uin)).toEqual([20003]);
        expect(filterUsers(users, '002').map((entry) => entry.uin)).toEqual([20002]);
    });

    it('returns everything for a blank query and nothing for a miss', () => {
        expect(filterUsers(users, '  ')).toHaveLength(3);
        expect(filterUsers(users, 'nobody')).toEqual([]);
    });
});

describe('group membership', () => {
    const groups = [
        group(30001, '摸鱼研究所', 20001, [
            member(20001, 'owner'),
            member(20002, 'admin'),
            member(BOT_UIN, 'member'),
        ]),
        group(30002, 'Bot 调试群', BOT_UIN, [member(BOT_UIN, 'owner'), member(20001, 'admin')]),
    ];

    it('counts groups per user', () => {
        const counts = groupMembershipCounts(groups);
        expect(counts.get(20001)).toBe(2);
        expect(counts.get(20002)).toBe(1);
        expect(counts.get(BOT_UIN)).toBe(2);
        expect(counts.get(99999)).toBeUndefined();
    });

    it('knows who owns a group and what role the bot holds', () => {
        expect([...ownedGroupIds(groups)].sort((a, b) => a - b)).toEqual([20001, BOT_UIN]);
        expect(botRoleLabel(groups[0]!, BOT_UIN)).toBe('成员');
        expect(botRoleLabel(groups[1]!, BOT_UIN)).toBe('群主');
        expect(
            botRoleLabel(group(30003, '外群', 20001, [member(20001, 'owner')]), BOT_UIN),
        ).toBeUndefined();
    });
});

describe('mute state', () => {
    it('describes unmuted, permanent and timed mutes', () => {
        expect(describeMute(0, NOW)).toBe('未禁言');
        expect(isMuted(0, NOW)).toBe(false);
        expect(describeMute(MUTE_PERMANENT, NOW)).toBe('永久禁言');
        expect(isMuted(MUTE_PERMANENT, NOW)).toBe(true);
        expect(describeMute(NOW + 600, NOW)).toMatch(
            /^禁言至 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/,
        );
        expect(isMuted(NOW + 600, NOW)).toBe(true);
        expect(describeMute(NOW - 1, NOW)).toBe('未禁言');
        expect(isMuted(NOW - 1, NOW)).toBe(false);
    });
});

describe('request candidates', () => {
    const users = [
        user(BOT_UIN, 'MockBot'),
        user(20001, '夜雨', { isFriend: true }),
        user(20002, '青衫', { isFriend: true }),
        user(20003, 'Luna'),
        user(20004, '大橘'),
    ];
    const groups = [
        group(30001, '有 bot 的群', 20001, [
            member(20001, 'owner'),
            member(BOT_UIN, 'member'),
            member(20003, 'member'),
        ]),
        group(30002, 'bot 当群主', BOT_UIN, [member(BOT_UIN, 'owner'), member(20002, 'admin')]),
        group(30003, '没有 bot', 20001, [member(20001, 'owner'), member(20004, 'member')]),
    ];

    it('lets only strangers send a friend request', () => {
        expect(
            requestActorCandidates('friend', users, undefined).map((entry) => entry.uin),
        ).toEqual([20003, 20004]);
    });

    it('invites only into groups the bot is outside, by a member of that group', () => {
        expect(
            requestGroupCandidates('invite', groups, BOT_UIN).map((entry) => entry.groupId),
        ).toEqual([30003]);
        const outside = groups[2]!;
        expect(requestActorCandidates('invite', users, outside).map((entry) => entry.uin)).toEqual([
            20001, 20004,
        ]);
    });

    it('sends join requests only where the bot can approve them, from non-members', () => {
        expect(
            requestGroupCandidates('add', groups, BOT_UIN).map((entry) => entry.groupId),
        ).toEqual([30002]);
        expect(requestActorCandidates('add', users, groups[1]).map((entry) => entry.uin)).toEqual([
            20001, 20003, 20004,
        ]);
    });

    it('explains an empty picker', () => {
        expect(requestGateHint('friend', groups, BOT_UIN)).toContain('非好友');
        expect(
            requestGateHint(
                'invite',
                groups.filter((entry) => entry.groupId !== 30003),
                BOT_UIN,
            ),
        ).toContain('已经在所有群里');
        expect(requestGateHint('invite', groups, BOT_UIN)).toContain('其他成员');
        expect(
            requestGateHint(
                'add',
                groups.filter((entry) => entry.groupId !== 30002),
                BOT_UIN,
            ),
        ).toContain('群主或管理员');
    });
});
