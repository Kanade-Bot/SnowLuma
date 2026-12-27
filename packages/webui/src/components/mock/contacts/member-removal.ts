import type { MockMember } from '@/lib/api/mock-types';
import { memberDisplay } from './shared';

/** How a member leaves: on their own, or removed by the operator. */
export type MemberRemovalMode = 'leave' | 'kick';

export interface MemberRemoval {
    member: MockMember;
    mode: MemberRemovalMode;
}

export interface MemberRemovalCopy {
    title: string;
    description: string;
    confirmText: string;
}

/**
 * The confirmation for removing a member. Both modes change the group and
 * reach the bot as a `group_decrease` notice, so both are confirmed; the copy
 * spells out which of the two is about to happen.
 */
export function memberRemovalCopy(
    removal: MemberRemoval | null,
    groupName: string,
    operatorName: string,
): MemberRemovalCopy {
    if (!removal) {
        return { title: '移出群聊', description: '', confirmText: '确认' };
    }

    const who = `${memberDisplay(removal.member)}（${removal.member.uin}）`;

    if (removal.mode === 'leave') {
        return {
            title: '退群',
            description: `将让${who}主动退出「${groupName}」。bot 会收到 group_decrease（leave）通知；退群是成员自己的行为，不涉及操作者。`,
            confirmText: '退群',
        };
    }

    return {
        title: '移出群聊',
        description: `将把${who}移出「${groupName}」。bot 会收到 group_decrease（kick）通知，操作者为${operatorName}。`,
        confirmText: '移出',
    };
}
