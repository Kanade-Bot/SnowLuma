import type { PickerOption } from '@/components/ui/picker';
import type { MockGroup, MockUser } from '@/lib/api/mock-types';
import { groupPickerOptions, userPickerOptions } from './shared';

/** The three request shapes `createRequest` accepts, in UI vocabulary. */
export type RequestKind = 'friend' | 'invite' | 'add';

export const REQUEST_KIND_OPTIONS: ReadonlyArray<{ value: RequestKind; label: string }> = [
    { value: 'friend', label: '好友申请' },
    { value: 'invite', label: '邀请 bot 入群' },
    { value: 'add', label: '入群申请' },
];

export function isRequestKind(value: string): value is RequestKind {
    return value === 'friend' || value === 'invite' || value === 'add';
}

/**
 * Groups a request of `kind` can target. Inviting needs the bot outside the
 * group; a join request is only worth sending where the bot can approve it.
 */
export function requestGroupCandidates(
    kind: RequestKind,
    groups: readonly MockGroup[],
    botUin: number,
): MockGroup[] {
    switch (kind) {
        case 'friend':
            return [];
        case 'invite':
            return groups.filter((group) => !group.members.some((member) => member.uin === botUin));
        case 'add':
            return groups.filter((group) => {
                const role = group.members.find((member) => member.uin === botUin)?.role;
                return role === 'owner' || role === 'admin';
            });
    }
}

/** Users allowed to act for `kind`: a stranger asks to be a friend, a member invites, a stranger applies. */
export function requestActorCandidates(
    kind: RequestKind,
    users: readonly MockUser[],
    group: MockGroup | undefined,
): MockUser[] {
    const inGroup = (uin: number) => group?.members.some((member) => member.uin === uin) ?? false;

    switch (kind) {
        case 'friend':
            return users.filter((user) => !user.isBot && !user.isFriend);
        case 'invite':
            return users.filter((user) => !user.isBot && inGroup(user.uin));
        case 'add':
            return users.filter((user) => !user.isBot && !inGroup(user.uin));
    }
}

/** Why a request form has nothing to pick, so an empty picker is explained rather than blank. */
export function requestGateHint(
    kind: RequestKind,
    groups: readonly MockGroup[],
    botUin: number,
): string {
    switch (kind) {
        case 'friend':
            return '没有非好友的用户：先在通讯录里添加一个用户，或取消某个用户的好友关系。';
        case 'invite':
            return requestGroupCandidates(kind, groups, botUin).length === 0
                ? 'bot 已经在所有群里（或还没有群），没有可邀请它加入的群。'
                : '所选群里没有能发出邀请的其他成员。';
        case 'add':
            return requestGroupCandidates(kind, groups, botUin).length === 0
                ? 'bot 需要是群主或管理员才能处理入群申请，目前没有这样的群。'
                : '所有用户都已在所选群里，没有能申请入群的人。';
    }
}

export function requestGroupPickerOptions(
    kind: RequestKind,
    groups: readonly MockGroup[],
    botUin: number,
): PickerOption[] {
    return groupPickerOptions(requestGroupCandidates(kind, groups, botUin));
}

export function requestActorPickerOptions(
    kind: RequestKind,
    users: readonly MockUser[],
    group: MockGroup | undefined,
): PickerOption[] {
    return userPickerOptions(requestActorCandidates(kind, users, group));
}
