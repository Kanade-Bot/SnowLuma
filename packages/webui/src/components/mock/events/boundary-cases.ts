import { isMockUin } from '@/components/mock/contacts/shared';
import type {
    MockConversation,
    MockGroup,
    MockSegment,
    MockSendMessageInput,
    MockUser,
} from '@/lib/api/mock-types';

export type BoundaryCaseId = 'long' | 'at' | 'space' | 'emoji' | 'cq' | 'command';

export const BOUNDARY_CASES: ReadonlyArray<{
    id: BoundaryCaseId;
    label: string;
    description: string;
}> = [
    { id: 'long', label: '超长文本', description: '4000 字的中英混排文本，检验分段、截断与存储' },
    { id: 'at', label: '纯 @', description: '只有一个 @bot 的段，没有任何文字' },
    { id: 'space', label: '空格消息', description: '内容只有一个空格' },
    {
        id: 'emoji',
        label: '昵称含 emoji 的用户发言',
        description: '发言者昵称带 emoji；没有这样的用户就新建一个',
    },
    { id: 'cq', label: 'CQ 码字面量', description: '内容看起来是 CQ 码，但按纯文本发送' },
    { id: 'command', label: '像 bot 命令的普通消息', description: '以 /help 开头，但只是普通聊天' },
];

export const LONG_TEXT_LENGTH = 4000;
const CJK_CHUNK = '这是一段用来测试超长消息边界的中文文本，包含标点。';
const LATIN_CHUNK = 'The quick brown fox jumps over the lazy dog. ';

/** Exactly `length` code units of alternating CJK and Latin text. */
export function longBoundaryText(length = LONG_TEXT_LENGTH): string {
    let text = '';

    for (let round = 0; text.length < length; round += 1) {
        text += round % 2 === 0 ? CJK_CHUNK : LATIN_CHUNK;
    }

    return text.slice(0, length);
}

/** Only an `at` segment for the bot; the backend resolves the mention text from the world. */
export function pureAtSegments(botUin: number): MockSegment[] {
    return [{ type: 'at', data: { qq: String(botUin) } }];
}

export const SPACE_MESSAGE = ' ';
export const CQ_LITERAL = '[CQ:face,id=14][CQ:image,file=x.png]';
export const COMMAND_LIKE_MESSAGE = '/help 一条看起来像命令的普通消息';
export const EMOJI_NICKNAME = '🦊 小狐狸🦊';
export const EMOJI_MESSAGE = '大家好，我的昵称里有 emoji，看看卡片和 @ 列表渲染得对不对。';
/** Generated users start here too, so a created emoji user sits in the same id band. */
export const EMOJI_UIN_BASE = 21000;

const EMOJI_PATTERN = /\p{Extended_Pictographic}/u;

export function containsEmoji(text: string): boolean {
    return EMOJI_PATTERN.test(text);
}

/** The first id at or above `base` no current user has. */
export function firstFreeUin(
    users: readonly Pick<MockUser, 'uin'>[],
    base = EMOJI_UIN_BASE,
): number {
    const taken = new Set(users.map((user) => user.uin));
    let candidate = base;

    while (taken.has(candidate) && isMockUin(String(candidate))) {
        candidate += 1;
    }

    return candidate;
}

export type EmojiAuthor =
    | { kind: 'existing'; uin: number; nickname: string }
    | { kind: 'create'; uin: number; nickname: string };

/**
 * A member of the target group (or the peer of a private conversation) whose
 * nickname already carries an emoji; otherwise the user to create for it.
 */
export function pickEmojiAuthor(
    users: readonly MockUser[],
    conversation: Pick<MockConversation, 'kind' | 'groupId' | 'peerUin'>,
    groups: readonly MockGroup[],
): EmojiAuthor {
    const candidates =
        conversation.kind === 'group'
            ? (groups.find((group) => group.groupId === conversation.groupId)?.members ?? [])
                  .filter((member) => !member.isBot)
                  .flatMap((member) => users.filter((user) => user.uin === member.uin))
            : users.filter((user) => user.uin === conversation.peerUin);
    const found = candidates.find((user) => containsEmoji(user.nickname));

    if (found) {
        return { kind: 'existing', uin: found.uin, nickname: found.nickname };
    }

    return { kind: 'create', uin: firstFreeUin(users), nickname: EMOJI_NICKNAME };
}

/** What each quick button sends. `authorUin` is resolved by the caller. */
export function boundaryInput(
    id: BoundaryCaseId,
    context: { botUin: number; authorUin: number },
): MockSendMessageInput {
    const { botUin, authorUin } = context;

    switch (id) {
        case 'long':
            return { authorUin, content: longBoundaryText() };
        case 'at':
            return { authorUin, content: pureAtSegments(botUin) };
        case 'space':
            return { authorUin, content: SPACE_MESSAGE, autoEscape: true };
        case 'emoji':
            return { authorUin, content: EMOJI_MESSAGE };
        case 'cq':
            return { authorUin, content: CQ_LITERAL, autoEscape: true };
        case 'command':
            return { authorUin, content: COMMAND_LIKE_MESSAGE };
    }
}
