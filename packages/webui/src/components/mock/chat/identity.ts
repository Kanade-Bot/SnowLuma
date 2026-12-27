import { mockAvatarUrl } from '@/lib/api/mock-types';
import type { MockConversation, MockRole, MockWorld } from '@/lib/api/mock-types';
import { conversationRef, findGroup, memberDisplayName, roleLabel } from './conversation';

/** Someone the tester can speak as. The bot is never an option: its messages come from itself. */
export interface IdentityOption {
    uin: number;
    name: string;
    /** True while the uin is on the group's member list. */
    member: boolean;
    role: MockRole | null;
}

/** `sender.role` override choices; `none` reports the member's real role. */
export const ROLE_OVERRIDE_OPTIONS: ReadonlyArray<{ value: 'none' | MockRole; label: string }> = [
    { value: 'none', label: '不覆盖' },
    { value: 'owner', label: '群主' },
    { value: 'admin', label: '管理员' },
    { value: 'member', label: '成员' },
];

export function roleOverrideLabel(value: 'none' | MockRole): string {
    return ROLE_OVERRIDE_OPTIONS.find((option) => option.value === value)?.label ?? '不覆盖';
}

/**
 * Who may speak in a group: every member, then every other user in the world
 * so a stranger's message can be simulated without joining first. The mock
 * backend delivers either; non-members are flagged so the tester knows the
 * event carries no role. Private and temp chats are fixed to the peer and
 * return nothing.
 */
export function identityOptions(
    conversation: MockConversation,
    world: MockWorld | null,
): IdentityOption[] {
    const ref = conversationRef(conversation);

    if (!world || !ref || ref.kind !== 'group') {
        return [];
    }

    const members = findGroup(world, ref.groupId)?.members ?? [];
    const memberUins = new Set(members.map((member) => member.uin));
    const options: IdentityOption[] = [];

    for (const member of members) {
        if (member.uin === world.botUin) {
            continue;
        }

        options.push({
            uin: member.uin,
            name: memberDisplayName(member),
            member: true,
            role: member.role,
        });
    }

    for (const user of world.users) {
        if (user.uin === world.botUin || memberUins.has(user.uin)) {
            continue;
        }

        options.push({
            uin: user.uin,
            name: user.nickname || String(user.uin),
            member: false,
            role: null,
        });
    }

    return options;
}

/** The uin the composer speaks as when the tester has not chosen one. */
export function defaultIdentityUin(
    conversation: MockConversation | null,
    world: MockWorld | null,
): number | null {
    if (!conversation) {
        return null;
    }

    const ref = conversationRef(conversation);

    if (ref && ref.kind !== 'group') {
        return ref.peerUin;
    }

    return conversation ? (identityOptions(conversation, world)[0]?.uin ?? null) : null;
}

/** The role a group (or temp session's source group) reports for a uin; null outside any group. */
export function identityRole(
    uin: number,
    conversation: MockConversation | null,
    world: MockWorld | null,
): MockRole | null {
    const ref = conversation ? conversationRef(conversation) : null;

    if (!ref || ref.kind === 'private') {
        return null;
    }

    return (
        findGroup(world, ref.groupId)?.members.find((member) => member.uin === uin)?.role ?? null
    );
}

/** The identity as the switcher shows it: name, uin and the role the event will report. */
export function describeIdentity(
    uin: number,
    conversation: MockConversation | null,
    world: MockWorld | null,
    override: 'none' | MockRole,
): { name: string; roleText: string; avatar: string } {
    const ref = conversation ? conversationRef(conversation) : null;
    const inGroup = ref !== null && ref.kind !== 'private';
    const member = inGroup
        ? (findGroup(world, ref.groupId)?.members.find((candidate) => candidate.uin === uin) ??
          null)
        : null;
    const user = world?.users.find((candidate) => candidate.uin === uin);
    const realRole = !inGroup ? '' : member ? roleLabel(member.role) : '不是成员';

    return {
        name: member ? memberDisplayName(member) : user?.nickname || String(uin),
        roleText: override === 'none' ? realRole : roleOverrideLabel(override),
        avatar: mockAvatarUrl(uin),
    };
}
