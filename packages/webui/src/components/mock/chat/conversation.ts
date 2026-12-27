import { formatMockDateTime, formatMockTime } from '@/lib/api/mock-types';
import type {
    MockConversation,
    MockEntry,
    MockGroup,
    MockMember,
    MockMessage,
    MockRole,
    MockWorld,
} from '@/lib/api/mock-types';
import { elementLabel, type MessageElement } from '@/lib/api/mock-element';

/** What a conversation key encodes; mirrors the backend's `parseConversationKey`. */
export type MockConversationRef =
    | { kind: 'group'; groupId: number }
    | { kind: 'private'; peerUin: number }
    | { kind: 'temp'; peerUin: number; groupId: number };

const KEY_PATTERN = /^(g|u|t)_(\d{5,10})(?:_(\d{5,10}))?$/;

/** Null for anything that is not a well-formed mock conversation key. */
export function parseMockConversationKey(key: string): MockConversationRef | null {
    const match = KEY_PATTERN.exec(key);

    if (!match) {
        return null;
    }

    const [, kind, peer, group] = match;

    if (kind === 'g' && group === undefined) {
        return { kind: 'group', groupId: Number(peer) };
    }

    if (kind === 'u' && group === undefined) {
        return { kind: 'private', peerUin: Number(peer) };
    }

    if (kind === 't' && group !== undefined) {
        return { kind: 'temp', peerUin: Number(peer), groupId: Number(group) };
    }

    return null;
}

/** The conversation a list row refers to, read from its fields and falling back to its key. */
export function conversationRef(conversation: MockConversation): MockConversationRef | null {
    if (conversation.kind === 'group' && conversation.groupId !== undefined) {
        return { kind: 'group', groupId: conversation.groupId };
    }

    if (conversation.kind === 'private' && conversation.peerUin !== undefined) {
        return { kind: 'private', peerUin: conversation.peerUin };
    }

    if (
        conversation.kind === 'temp' &&
        conversation.peerUin !== undefined &&
        conversation.groupId !== undefined
    ) {
        return { kind: 'temp', peerUin: conversation.peerUin, groupId: conversation.groupId };
    }

    return parseMockConversationKey(conversation.key);
}

export function conversationRefLabel(ref: MockConversationRef): string {
    switch (ref.kind) {
        case 'group':
            return `群 ${ref.groupId}`;
        case 'temp':
            return `${ref.peerUin} 的临时会话（群 ${ref.groupId}）`;
        case 'private':
            return `私聊 ${ref.peerUin}`;
    }
}

/** A list row for a key the list does not carry (a deep link to a chat without messages). */
export function conversationFromKey(key: string): MockConversation | null {
    const ref = parseMockConversationKey(key);

    if (!ref) {
        return null;
    }

    return {
        key,
        kind: ref.kind,
        ...(ref.kind === 'group' ? { groupId: ref.groupId } : { peerUin: ref.peerUin }),
        ...(ref.kind === 'temp' ? { groupId: ref.groupId } : {}),
        title: conversationRefLabel(ref),
        avatarUin: ref.kind === 'group' ? ref.groupId : ref.peerUin,
        lastN: 0,
        lastTime: 0,
        lastPreview: '',
        messageCount: 0,
        unread: 0,
    };
}

/** Human-readable title for a key the conversation list does not know. */
export function conversationLabel(key: string): string {
    const ref = parseMockConversationKey(key);

    return ref ? conversationRefLabel(ref) : key;
}

export type Existence = 'yes' | 'no' | 'unknown';

/**
 * The conversation to open for a URL-driven selection: the key the URL names,
 * once per key. Null when the URL names none or that key is already open, so
 * a list click (which opens first and then syncs the URL) does not reload it.
 */
export function nextOpenedKey(
    searchConversation: string | undefined,
    lastOpened: string | null,
): string | null {
    if (searchConversation === undefined || searchConversation === lastOpened) {
        return null;
    }

    return searchConversation;
}

/**
 * Whether a key the URL names is a conversation the tester can open. The list
 * is the source of truth; the world answers for groups the bot is not in and
 * for chats without messages, which the list omits until they have entries.
 */
export function conversationExists(
    key: string,
    conversations: readonly MockConversation[],
    world: MockWorld | null,
): Existence {
    if (conversations.some((conversation) => conversation.key === key)) {
        return 'yes';
    }

    if (!world) {
        return 'unknown';
    }

    const ref = parseMockConversationKey(key);

    if (!ref) {
        return 'no';
    }

    if (ref.kind === 'group') {
        return world.groups.some((group) => group.groupId === ref.groupId) ? 'yes' : 'no';
    }

    return world.users.some((user) => user.uin === ref.peerUin) ? 'yes' : 'no';
}

export function findGroup(world: MockWorld | null, groupId: number | undefined): MockGroup | null {
    if (!world || groupId === undefined) {
        return null;
    }

    return world.groups.find((group) => group.groupId === groupId) ?? null;
}

/** Whether the bot can send into the group; unknown until the world has loaded. */
export function botGroupMembership(
    groupId: number | undefined,
    world: MockWorld | null,
): 'member' | 'absent' | 'unknown' {
    if (!world || groupId === undefined) {
        return 'unknown';
    }

    const group = findGroup(world, groupId);

    if (!group) {
        return 'absent';
    }

    return group.members.some((member) => member.uin === world.botUin) ? 'member' : 'absent';
}

export function roleLabel(role: MockRole | null | undefined): string {
    switch (role) {
        case 'owner':
            return '群主';
        case 'admin':
            return '管理员';
        case 'member':
            return '成员';
        default:
            return '不是成员';
    }
}

/** The role the UI reports for a uin: the live group member list, or an entry's snapshot. */
export function memberRole(
    world: MockWorld | null,
    groupId: number | undefined,
    uin: number,
): MockRole | null {
    return findGroup(world, groupId)?.members.find((member) => member.uin === uin)?.role ?? null;
}

export function memberDisplayName(member: Pick<MockMember, 'uin' | 'nickname' | 'card'>): string {
    return member.card || member.nickname || String(member.uin);
}

/** Card in a group context, then nickname, then the bot's remark; undefined when nothing is known. */
export function resolveUinName(
    world: MockWorld | null,
    groupId: number | undefined,
    uin: number,
): string | undefined {
    const member = findGroup(world, groupId)?.members.find((candidate) => candidate.uin === uin);
    const user = world?.users.find((candidate) => candidate.uin === uin);

    return member?.card || member?.nickname || user?.nickname || user?.remark || undefined;
}

/** `MockElementView`'s name resolver, so an `at` element without text shows a name, not a number. */
export function atNameResolver(
    world: MockWorld | null,
    groupId: number | undefined,
): (uin: number) => string | undefined {
    return (uin) => resolveUinName(world, groupId, uin);
}

/** The way a group message shows its author: card, nickname, remark, then the bare uin. */
export function uinDisplayName(
    world: MockWorld | null,
    groupId: number | undefined,
    uin: number,
): string {
    return resolveUinName(world, groupId, uin) || String(uin);
}

/** The author as the entry itself recorded it; the uin once the user is deleted. */
export function entryAuthorName(entry: MockMessage): string {
    if (entry.author) {
        return entry.author.card || entry.author.nickname || String(entry.authorUin);
    }

    return `已删除用户 ${entry.authorUin}`;
}

/** Compact preview of an entry, for quotes. */
export function entryPreview(entry: MockEntry): string {
    if (entry.kind === 'system') {
        return entry.text;
    }

    if (entry.recalled) {
        return '（已撤回）';
    }

    const text = entry.elements
        .map((element) =>
            element.type === 'text' ? String(element.text ?? '') : elementLabel(element),
        )
        .join('')
        .replace(/\s+/g, ' ')
        .trim();

    return text.slice(0, 80) || '（空消息）';
}

/** The message a `reply` element quotes, by the OneBot `message_id` it carries. */
export function findQuotedEntry(
    elements: readonly MessageElement[],
    entries: readonly MockEntry[],
): MockMessage | null {
    for (const element of elements) {
        if (element.type !== 'reply') {
            continue;
        }

        const id = element.replyMessageId;

        if (typeof id !== 'number') {
            continue;
        }

        const found = findEntryByOneBotId(entries, id);

        if (found) {
            return found;
        }
    }

    return null;
}

/** The entry a `?highlight=<message_id>` deep link points at, if it is on the loaded page. */
export function findEntryByOneBotId(
    entries: readonly MockEntry[],
    onebotMessageId: number,
): MockMessage | null {
    for (const entry of entries) {
        if (entry.kind === 'message' && entry.onebotMessageId === onebotMessageId) {
            return entry;
        }
    }

    return null;
}

/** True when an `at` element targets the bot. */
export function mentionsBot(entry: MockMessage, botUin: number): boolean {
    return entry.elements.some((element) => element.type === 'at' && element.targetUin === botUin);
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Short relative time for list rows; absolute once the entry is from an earlier day. */
export function relativeMockTime(unixSeconds: number, nowMs: number = Date.now()): string {
    if (!unixSeconds) {
        return '';
    }

    const age = Math.max(0, Math.floor(nowMs / 1000) - unixSeconds);

    if (age < MINUTE) {
        return '刚刚';
    }

    if (age < HOUR) {
        return `${Math.floor(age / MINUTE)} 分钟前`;
    }

    const date = new Date(unixSeconds * 1000);
    const now = new Date(nowMs);
    const sameDay =
        date.getFullYear() === now.getFullYear() &&
        date.getMonth() === now.getMonth() &&
        date.getDate() === now.getDate();

    if (sameDay) {
        return formatMockTime(unixSeconds);
    }

    if (age < DAY) {
        return `昨天 ${formatMockTime(unixSeconds)}`;
    }

    return formatMockDateTime(unixSeconds).slice(0, 10);
}
