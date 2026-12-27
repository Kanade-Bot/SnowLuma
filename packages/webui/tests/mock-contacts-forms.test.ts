import { describe, expect, it } from 'vitest';
import {
    buildGroupCreate,
    buildGroupPatch,
    emptyGroupForm,
    groupFormFromGroup,
} from '../src/components/mock/contacts/group-form';
import {
    describeGenerated,
    emptyGenerateForm,
    parseGenerateForm,
} from '../src/components/mock/contacts/generate-users';
import {
    buildMemberPatch,
    memberFormFromMember,
} from '../src/components/mock/contacts/member-form';
import { MUTE_PERMANENT } from '../src/components/mock/contacts/shared';
import {
    buildUserInput,
    emptyUserForm,
    userFormFromUser,
} from '../src/components/mock/contacts/user-form';
import { parseWorldFile, worldExportFilename } from '../src/components/mock/contacts/world-data';
import type { MockGroup, MockMember, MockUser } from '../src/lib/api/mock-types';

const NOW = 1_800_000_000;

function patchOf(result: ReturnType<typeof buildMemberPatch>) {
    return result.ok ? result.value.patch : undefined;
}

function member(extra: Partial<MockMember> = {}): MockMember {
    return {
        uin: 20003,
        nickname: 'Luna',
        role: 'member',
        card: '月亮',
        title: '',
        joinTime: 1767225600,
        shutUpUntil: 0,
        muted: false,
        isBot: false,
        ...extra,
    };
}

function group(extra: Partial<MockGroup> = {}): MockGroup {
    return {
        groupId: 30001,
        name: '摸鱼研究所',
        ownerUin: 20001,
        announcement: '欢迎',
        description: '',
        remark: '',
        allMutedUntil: 0,
        allMuted: false,
        createTime: 1767225600,
        memberMax: 200,
        members: [member()],
        ...extra,
    };
}

describe('buildUserInput', () => {
    it('builds an addUser body and an updateUser patch from a valid form', () => {
        const form = {
            ...emptyUserForm(),
            uin: ' 20007 ',
            nickname: ' 新人 ',
            remark: '备注',
            sex: 'female' as const,
            age: '23',
            level: '7',
            sign: '你好',
            isFriend: true,
        };
        const result = buildUserInput(form, { friend: true });

        expect(result.ok).toBe(true);

        if (!result.ok) {
            return;
        }

        expect(result.value.create).toEqual({
            uin: 20007,
            nickname: '新人',
            remark: '备注',
            sex: 'female',
            sign: '你好',
            age: 23,
            level: 7,
            isFriend: true,
        });
        expect(result.value.patch).toEqual({
            nickname: '新人',
            remark: '备注',
            sex: 'female',
            sign: '你好',
            age: 23,
            level: 7,
            isFriend: true,
        });
    });

    it('leaves blank age and level out so the backend applies its own default', () => {
        const result = buildUserInput(
            { ...emptyUserForm(), uin: '20007', nickname: '新人' },
            { friend: false },
        );

        expect(result.ok && result.value.create).toEqual({
            uin: 20007,
            nickname: '新人',
            remark: '',
            sex: 'unknown',
            sign: '',
        });
        expect(result.ok && 'isFriend' in result.value.create).toBe(false);
    });

    it('omits the friend flag for the bot profile', () => {
        const result = buildUserInput(
            { ...emptyUserForm(), uin: '1234567890', nickname: 'MockBot', isFriend: true },
            { friend: false },
        );

        expect(result.ok && result.value.patch).toEqual({
            nickname: 'MockBot',
            remark: '',
            sex: 'unknown',
            sign: '',
        });
    });

    it('reports every invalid field at once', () => {
        const result = buildUserInput(
            { ...emptyUserForm(), uin: '1234', nickname: '   ', age: '201', level: '1.5' },
            { friend: true },
        );

        expect(result.ok).toBe(false);

        if (result.ok) {
            return;
        }

        expect(Object.keys(result.errors).sort()).toEqual(['age', 'level', 'nickname', 'uin']);
    });

    it('round-trips a user through the form', () => {
        const user: MockUser = {
            uin: 20002,
            nickname: '青衫客',
            remark: '',
            sex: 'male',
            age: 27,
            sign: 'coding & coffee',
            level: 45,
            isFriend: true,
            isBot: false,
        };
        const result = buildUserInput(userFormFromUser(user), { friend: true });

        expect(result.ok && result.value.patch).toEqual({
            nickname: '青衫客',
            remark: '',
            sex: 'male',
            sign: 'coding & coffee',
            age: 27,
            level: 45,
            isFriend: true,
        });
    });
});

describe('buildGroupCreate', () => {
    it('builds a valid group', () => {
        const result = buildGroupCreate({
            ...emptyGroupForm(),
            groupId: '30010',
            name: ' 新群 ',
            ownerUin: '20001',
            memberMax: '50',
        });

        expect(result.ok && result.value).toEqual({
            groupId: 30010,
            name: '新群',
            ownerUin: 20001,
            memberMax: 50,
        });
    });

    it('treats a blank or zero member cap as the backend default', () => {
        const blank = buildGroupCreate({
            ...emptyGroupForm(),
            groupId: '30010',
            name: '新群',
            ownerUin: '20001',
            memberMax: '',
        });
        const zero = buildGroupCreate({
            ...emptyGroupForm(),
            groupId: '30010',
            name: '新群',
            ownerUin: '20001',
            memberMax: '0',
        });

        expect(blank.ok && blank.value.memberMax).toBeUndefined();
        expect(zero.ok && zero.value.memberMax).toBeUndefined();
    });

    it('rejects a bad id, owner, name and cap together', () => {
        const result = buildGroupCreate({
            ...emptyGroupForm(),
            groupId: '300',
            ownerUin: 'abc',
            name: '',
            memberMax: '2001',
        });

        expect(result.ok).toBe(false);

        if (result.ok) {
            return;
        }

        expect(Object.keys(result.errors).sort()).toEqual([
            'groupId',
            'memberMax',
            'name',
            'ownerUin',
        ]);
    });
});

describe('buildGroupPatch', () => {
    it('sends only the fields that changed', () => {
        const current = group();
        const result = buildGroupPatch(current, {
            ...groupFormFromGroup(current),
            announcement: '新公告',
            memberMax: '500',
        });

        expect(result.ok && result.value.patch).toEqual({ announcement: '新公告', memberMax: 500 });
        expect(result.ok && result.value.changed).toEqual(['公告', '人数上限']);
    });

    it('returns an empty patch when nothing changed so no name-change notice is sent', () => {
        const current = group();
        const result = buildGroupPatch(current, groupFormFromGroup(current));

        expect(result.ok && result.value.patch).toEqual({});
        expect(result.ok && result.value.changed).toEqual([]);
    });

    it('includes a rename and rejects an empty name', () => {
        const current = group();
        const renamed = buildGroupPatch(current, {
            ...groupFormFromGroup(current),
            name: '改名了',
        });
        const blank = buildGroupPatch(current, { ...groupFormFromGroup(current), name: ' ' });

        expect(renamed.ok && renamed.value.changed).toEqual(['群名']);
        expect(blank.ok).toBe(false);
    });
});

describe('buildMemberPatch', () => {
    it('returns nothing for an unchanged member', () => {
        const current = member();
        const result = buildMemberPatch(current, memberFormFromMember(current), NOW);

        expect(result.ok && result.value).toEqual({ patch: {}, changed: [] });
    });

    it('collects card, title and role changes', () => {
        const current = member();
        const result = buildMemberPatch(
            current,
            { card: '月月', title: '设计师', role: 'admin', mute: 'none' },
            NOW,
        );

        expect(result.ok && result.value.patch).toEqual({
            card: '月月',
            title: '设计师',
            role: 'admin',
        });
        expect(result.ok && result.value.changed).toEqual(['群名片', '群头衔', '设为管理员']);
    });

    it('never changes the owner role directly', () => {
        const current = member({ role: 'owner' });
        const form = { ...memberFormFromMember(current), role: 'member' as const };
        const result = buildMemberPatch(current, form, NOW);

        expect(result.ok && result.value.patch).toEqual({});
    });

    it('lifts a mute only when asked', () => {
        const current = member({ shutUpUntil: NOW + 600, muted: true });
        const form = memberFormFromMember(current);

        expect(form.mute).toBe('keep');
        expect(patchOf(buildMemberPatch(current, form, NOW))).toEqual({});
        expect(patchOf(buildMemberPatch(current, { ...form, mute: 'none' }, NOW))).toEqual({
            shutUpUntil: 0,
        });
    });

    it('expresses new mutes as expiries', () => {
        const current = member();
        const form = memberFormFromMember(current);

        expect(patchOf(buildMemberPatch(current, { ...form, mute: '600' }, NOW))).toEqual({
            shutUpUntil: NOW + 600,
        });
        expect(patchOf(buildMemberPatch(current, { ...form, mute: 'permanent' }, NOW))).toEqual({
            shutUpUntil: MUTE_PERMANENT,
        });
    });

    it('rejects over-long card and title', () => {
        const current = member();
        const form = memberFormFromMember(current);
        const result = buildMemberPatch(
            current,
            { ...form, card: 'x'.repeat(65), title: 't'.repeat(19) },
            NOW,
        );

        expect(result.ok).toBe(false);

        if (result.ok) {
            return;
        }

        expect(Object.keys(result.errors).sort()).toEqual(['card', 'title']);
    });
});

describe('parseGenerateForm', () => {
    it('accepts 1 to 5000 users with a seed', () => {
        expect(parseGenerateForm({ ...emptyGenerateForm(), count: '1', seed: 'a' })).toEqual({
            ok: true,
            value: { count: 1, seed: 'a' },
        });
        expect(parseGenerateForm({ count: '5000', seed: 'a', friend: true })).toEqual({
            ok: true,
            value: { count: 5000, seed: 'a', friend: true },
        });
    });

    it('rejects counts outside the range and a blank seed', () => {
        for (const count of ['0', '5001', 'abc', '', '2.5']) {
            expect(parseGenerateForm({ ...emptyGenerateForm(), count }).ok).toBe(false);
        }

        const blankSeed = parseGenerateForm({ ...emptyGenerateForm(), seed: ' ' });

        expect(blankSeed.ok).toBe(false);

        if (blankSeed.ok) {
            return;
        }

        expect(blankSeed.errors.seed).toBeDefined();
    });
});

describe('describeGenerated', () => {
    const users = [
        { uin: 21002, nickname: 'a' },
        { uin: 21007, nickname: 'b' },
    ] as MockUser[];

    it('reports the count and id span', () => {
        expect(describeGenerated(users)).toBe('已创建 2 个用户（QQ 号 21002～21007）');
        expect(describeGenerated(users.slice(0, 1))).toBe('已创建 1 个用户（21002）');
        expect(describeGenerated([])).toBe('没有创建任何用户');
    });
});

describe('parseWorldFile', () => {
    it('accepts a JSON object', () => {
        const parsed = parseWorldFile('{"format":1,"botUin":1234567890}');

        expect(parsed.ok).toBe(true);

        if (parsed.ok) {
            expect(parsed.value).toEqual({ format: 1, botUin: 1234567890 });
        }
    });

    it('rejects arrays, scalars and broken JSON with a reason', () => {
        expect(parseWorldFile('[]')).toEqual({
            ok: false,
            error: '导入文件必须是一个 JSON 对象（mock 世界导出文件）',
        });
        expect(parseWorldFile('null').ok).toBe(false);
        expect(parseWorldFile('42').ok).toBe(false);
        const broken = parseWorldFile('{"format":');
        expect(broken.ok).toBe(false);

        if (!broken.ok) {
            expect(broken.error).toContain('文件不是有效的 JSON');
        }
    });
});

describe('worldExportFilename', () => {
    it('is a filesystem-safe timestamp', () => {
        expect(worldExportFilename(new Date(2026, 11, 27, 9, 5, 7))).toBe(
            'mock-world-2026-12-27-09-05-07.json',
        );
    });
});
