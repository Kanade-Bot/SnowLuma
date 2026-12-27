import type { MessageElement } from '@snowluma/protocol/events';
import type {
    MockConversationDto,
    MockEntryDto,
    MockGroupDto,
    MockMessageDto,
    MockRequestDto,
    MockSystemLineDto,
    MockUserDto,
} from './dto';
import { onebotMessageId } from './events/ids';
import type { MockMediaStore } from './media/store';
import { mediaIdFromReference } from './media/store';
import { conversationKey, parseConversationKey } from './world/conversation';
import { onebotRequestFlag } from './world/identity-sync';
import type {
    MockConversationRef,
    MockGroup,
    MockMember,
    MockMessage,
    MockRequest,
    MockSystemLine,
    MockUser,
} from './world/types';
import type { MockWorld } from './world/world';

const PREVIEW_LENGTH = 80;

export function toUserDto(world: MockWorld, user: MockUser): MockUserDto {
    return {
        uin: user.uin,
        nickname: user.nickname,
        remark: user.remark,
        sex: user.sex,
        age: user.age,
        sign: user.sign,
        level: user.level,
        isFriend: user.isFriend,
        isBot: user.uin === world.botUin,
    };
}

export function toMemberDto(world: MockWorld, member: MockMember) {
    return {
        uin: member.uin,
        nickname: world.user(member.uin)?.nickname ?? '',
        role: member.role,
        card: member.card,
        title: member.title,
        joinTime: member.joinTime,
        shutUpUntil: member.shutUpUntil,
        muted: world.isMuted(member),
        isBot: member.uin === world.botUin,
    };
}

export function toGroupDto(world: MockWorld, group: MockGroup): MockGroupDto {
    return {
        groupId: group.groupId,
        name: group.name,
        ownerUin: group.ownerUin,
        announcement: group.announcement,
        description: group.description,
        remark: group.remark,
        allMutedUntil: group.allMutedUntil,
        allMuted: world.isGroupAllMuted(group),
        createTime: group.createTime,
        memberMax: group.memberMax,
        members: group.members.map((member) => toMemberDto(world, member)),
    };
}

export function toRequestDto(world: MockWorld, request: MockRequest): MockRequestDto {
    const group = request.groupId === undefined ? undefined : world.group(request.groupId);

    return {
        flag: request.flag,
        onebotFlag: onebotRequestFlag(request),
        sequence: request.sequence,
        type: request.type,
        fromUin: request.fromUin,
        fromNickname: world.user(request.fromUin)?.nickname ?? String(request.fromUin),
        ...(request.groupId !== undefined ? { groupId: request.groupId } : {}),
        ...(group ? { groupName: group.name } : {}),
        comment: request.comment,
        status: request.status,
        time: request.time,
        ...(request.resolvedBy ? { resolvedBy: request.resolvedBy } : {}),
        ...(request.reason ? { reason: request.reason } : {}),
    };
}

export function toMessageDto(
    world: MockWorld,
    media: MockMediaStore,
    message: MockMessage,
): MockMessageDto {
    const author = world.user(message.authorUin);
    const member =
        message.groupId === undefined
            ? undefined
            : world.member(message.groupId, message.authorUin);
    const missingMedia: number[] = [];

    message.elements.forEach((element, index) => {
        const id = mediaIdOfElement(element);

        if (id && !media.read(id)) {
            missingMedia.push(index);
        }
    });

    return {
        kind: 'message',
        id: message.id,
        n: message.n,
        scope: message.scope,
        conversationKey: world.entryKey(message),
        ...(message.groupId !== undefined ? { groupId: message.groupId } : {}),
        ...(message.peerUin !== undefined ? { peerUin: message.peerUin } : {}),
        authorUin: message.authorUin,
        author: author
            ? {
                  nickname: author.nickname,
                  card: member?.card ?? '',
                  ...(member ? { role: member.role } : {}),
              }
            : null,
        isBot: message.authorUin === world.botUin,
        time: message.time,
        msgSeq: message.msgSeq,
        ...(message.ntMsgSeq !== undefined ? { ntMsgSeq: message.ntMsgSeq } : {}),
        ...(message.clientSeq !== undefined ? { clientSeq: message.clientSeq } : {}),
        msgId: message.msgId,
        onebotMessageId: onebotMessageId(message),
        elements: message.elements,
        recalled: message.recalled,
        ...(message.recalledBy !== undefined ? { recalledBy: message.recalledBy } : {}),
        reactions: message.reactions,
        essence: message.essence,
        ...(message.essenceBy !== undefined ? { essenceBy: message.essenceBy } : {}),
        ...(message.mediaOrigins ? { mediaOrigins: message.mediaOrigins } : {}),
        ...(missingMedia.length ? { missingMedia } : {}),
    };
}

export function toSystemLineDto(world: MockWorld, line: MockSystemLine): MockSystemLineDto {
    return {
        kind: 'system',
        id: line.id,
        n: line.n,
        scope: line.scope,
        conversationKey: world.entryKey(line),
        ...(line.groupId !== undefined ? { groupId: line.groupId } : {}),
        ...(line.peerUin !== undefined ? { peerUin: line.peerUin } : {}),
        time: line.time,
        text: line.text,
    };
}

export function toEntryDto(
    world: MockWorld,
    media: MockMediaStore,
    entry: MockMessage | MockSystemLine,
): MockEntryDto {
    return 'elements' in entry ? toMessageDto(world, media, entry) : toSystemLineDto(world, entry);
}

/** The mock media an element references, if any. */
export function mediaIdOfElement(element: MessageElement): string | undefined {
    switch (element.type) {
        case 'image':
            return mediaIdFromReference(element.imageUrl ?? element.url ?? '');
        case 'record':
        case 'video':
        case 'file':
            return mediaIdFromReference(element.url ?? '');
        default:
            return undefined;
    }
}

export function conversationTitle(
    world: MockWorld,
    ref: MockConversationRef,
): { title: string; avatarUin: number } {
    switch (ref.kind) {
        case 'group': {
            const group = world.group(ref.groupId!);
            return { title: group?.name ?? `群 ${ref.groupId}`, avatarUin: ref.groupId! };
        }

        case 'temp': {
            const peer = world.user(ref.peerUin!);
            const group = world.group(ref.groupId!);
            return {
                title: `${peerName(peer, ref.peerUin!)}（${group?.name ?? ref.groupId}）`,
                avatarUin: ref.peerUin!,
            };
        }

        case 'private': {
            const peer = world.user(ref.peerUin!);
            return { title: peerName(peer, ref.peerUin!), avatarUin: ref.peerUin! };
        }
    }
}

function peerName(peer: MockUser | undefined, uin: number): string {
    return peer?.remark || peer?.nickname || String(uin);
}

/** Short text for the conversation list and quotes. */
export function entryPreview(entry: MockEntryDto | MockMessage | MockSystemLine): string {
    if (!('elements' in entry)) {
        return entry.text;
    }

    if (entry.recalled) {
        return '（已撤回）';
    }

    const text = entry.elements.map(elementPreview).join('').replace(/\s+/g, ' ').trim();
    return text.slice(0, PREVIEW_LENGTH) || '（空消息）';
}

export function elementPreview(element: MessageElement): string {
    switch (element.type) {
        case 'text':
            return element.text;

        case 'at': {
            const name = element.text?.trim();
            return name
                ? `${name} `
                : `@${element.targetUin === 0 ? '全体成员' : element.targetUin} `;
        }

        case 'face':
            return '[表情]';
        case 'reply':
            return '[回复]';
        case 'json':
            return '[卡片消息]';
        case 'xml':
            return '[XML 卡片]';
        case 'markdown':
            return '[Markdown]';
        case 'inline_keyboard':
            return '[键盘按钮]';
        case 'forward':
            return '[合并转发]';
        case 'image':
            return element.flash ? '[闪照]' : '[图片]';
        case 'record':
            return '[语音]';
        case 'video':
            return '[视频]';

        case 'mface': {
            const label = element.text?.trim();
            return label ? `[${label}]` : '[商城表情]';
        }

        case 'file':
            return element.fileName ? `[文件] ${element.fileName}` : '[文件]';
        case 'poke':
            return '[窗口抖动]';
        case 'flash_file':
            return '[闪传文件]';
    }
}

export interface ConversationCounts {
    lastN: number;
    messageCount: number;
}

/** One row of the conversation list. Unread comes from the runtime's read cursors. */
export function toConversationDto(
    world: MockWorld,
    media: MockMediaStore,
    ref: MockConversationRef,
    counts: ConversationCounts,
    unread: number,
): MockConversationDto {
    const { title, avatarUin } = conversationTitle(world, ref);
    const last = world.sliceConversation(conversationKey(ref), undefined, 1).entries[0];

    return {
        key: conversationKey(ref),
        kind: ref.kind,
        ...(ref.groupId !== undefined ? { groupId: ref.groupId } : {}),
        ...(ref.peerUin !== undefined ? { peerUin: ref.peerUin } : {}),
        title,
        avatarUin,
        lastN: counts.lastN,
        lastTime: last?.time ?? 0,
        lastPreview: last ? entryPreview(toEntryDto(world, media, last)) : '暂无消息',
        messageCount: counts.messageCount,
        unread,
    };
}

export function refOfKey(key: string): MockConversationRef | null {
    return parseConversationKey(key);
}
