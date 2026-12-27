import type { PickerOption } from '@/components/ui/picker';
import {
    formatMockDateTime,
    mockAvatarUrl,
    type MockGroup,
    type MockMember,
    type MockRole,
    type MockUser,
} from '@/lib/api/mock-types';

/** Same window as the backend's `isMockUin`: 5–10 digits that fit in uint32. */
export const MOCK_UIN_MAX = 0xffffffff;
/** QQ's own value for a mute that never ends. */
export const MUTE_PERMANENT = 0xffffffff;

export const ROLE_LABELS: Record<MockRole, string> = {
    owner: '群主',
    admin: '管理员',
    member: '成员',
};

export const SEX_LABELS: Record<MockUser['sex'], string> = {
    male: '男',
    female: '女',
    unknown: '未知',
};

export const SEX_OPTIONS: ReadonlyArray<{ value: MockUser['sex']; label: string }> = [
    { value: 'unknown', label: '未知' },
    { value: 'male', label: '男' },
    { value: 'female', label: '女' },
];

export function nowSeconds(): number {
    return Math.floor(Date.now() / 1000);
}

export function isMockUin(value: string): boolean {
    if (!/^\d{5,10}$/.test(value)) {
        return false;
    }

    // The backend validates the canonical number, so a leading zero ("01234") is not a 5-digit uin.
    const parsed = Number(value);
    return (
        Number.isSafeInteger(parsed) &&
        parsed > 0 &&
        parsed <= MOCK_UIN_MAX &&
        /^\d{5,10}$/.test(String(parsed))
    );
}

export function parseUin(value: string): number | null {
    return isMockUin(value) ? Number(value) : null;
}

/** What QQ shows for a user: the remark when set, else the nickname. */
export function userDisplay(user: Pick<MockUser, 'uin' | 'nickname' | 'remark'>): string {
    return user.remark || user.nickname || String(user.uin);
}

/** What a group shows for a member: the group card when set, else the nickname. */
export function memberDisplay(member: Pick<MockMember, 'uin' | 'nickname' | 'card'>): string {
    return member.card || member.nickname || String(member.uin);
}

export function userPickerOptions(users: readonly MockUser[]): PickerOption[] {
    return users.map((user) => ({
        value: String(user.uin),
        label: userDisplay(user),
        sub: String(user.uin),
        avatar: mockAvatarUrl(user.uin),
    }));
}

export function memberPickerOptions(members: readonly MockMember[]): PickerOption[] {
    return members.map((member) => ({
        value: String(member.uin),
        label: memberDisplay(member),
        sub: String(member.uin),
        avatar: mockAvatarUrl(member.uin),
    }));
}

export function groupPickerOptions(groups: readonly MockGroup[]): PickerOption[] {
    return groups.map((group) => ({
        value: String(group.groupId),
        label: group.name,
        sub: String(group.groupId),
        avatar: mockAvatarUrl(group.groupId),
    }));
}

/** Groups each user belongs to, keyed by uin. */
export function groupMembershipCounts(groups: readonly MockGroup[]): Map<number, number> {
    const counts = new Map<number, number>();

    for (const group of groups) {
        for (const member of group.members) {
            counts.set(member.uin, (counts.get(member.uin) ?? 0) + 1);
        }
    }

    return counts;
}

export function ownedGroupIds(groups: readonly MockGroup[]): Set<number> {
    return new Set(groups.map((group) => group.ownerUin));
}

/** The bot's member record, or undefined when the bot is not in the group. */
export function botMemberOf(group: MockGroup, botUin: number): MockMember | undefined {
    return group.members.find((member) => member.uin === botUin);
}

export function filterUsers(users: readonly MockUser[], query: string): MockUser[] {
    const needle = query.trim().toLowerCase();

    if (!needle) {
        return [...users];
    }

    return users.filter(
        (user) =>
            user.nickname.toLowerCase().includes(needle) ||
            user.remark.toLowerCase().includes(needle) ||
            String(user.uin).includes(needle),
    );
}

export function isMuted(shutUpUntil: number, now = nowSeconds()): boolean {
    return shutUpUntil === MUTE_PERMANENT || shutUpUntil > now;
}

export function describeMute(shutUpUntil: number, now = nowSeconds()): string {
    if (shutUpUntil === MUTE_PERMANENT) {
        return '永久禁言';
    }

    return shutUpUntil > now ? `禁言至 ${formatMockDateTime(shutUpUntil)}` : '未禁言';
}

/** `role` of the bot in a group as the UI words it; undefined when the bot is outside. */
export function botRoleLabel(group: MockGroup, botUin: number): string | undefined {
    const role = botMemberOf(group, botUin)?.role;
    return role === undefined ? undefined : ROLE_LABELS[role];
}
