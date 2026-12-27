import type {
    FriendMessage,
    GroupMessage,
    MessageElement,
    TempMessage,
} from '@snowluma/protocol/events';
import { mediaIdFromReference } from '../media/store';
import { uidForUin } from '../world/identity-sync';
import type { MockMessage } from '../world/types';
import type { MockWorld } from '../world/world';

export type MediaUrlResolver = (mediaId: string) => string;

export interface EventBuildOptions {
    /** Turns a stored media id into a URL the recipient can fetch. */
    mediaUrl: MediaUrlResolver;
}

/**
 * Stored elements reference media as `mock://media/<id>` so the public base
 * can change between runs. Events carry real URLs instead; this rewrites
 * only those references and leaves every other element untouched.
 */
export function materializeElements(
    elements: readonly MessageElement[],
    resolve: MediaUrlResolver,
): MessageElement[] {
    return elements.map((element) => {
        switch (element.type) {
            case 'image': {
                const id = mediaIdFromReference(element.imageUrl ?? element.url ?? '');

                if (!id) {
                    return element;
                }

                // Received pictures carry `imageUrl`; `url` is the send-side field.
                return { ...element, imageUrl: resolve(id), url: undefined };
            }

            case 'video': {
                const id = mediaIdFromReference(element.url ?? '');

                if (!id) {
                    return element;
                }

                const thumb = mediaIdFromReference(element.thumbUrl ?? '');
                return {
                    ...element,
                    url: resolve(id),
                    ...(thumb ? { thumbUrl: resolve(thumb) } : {}),
                };
            }

            case 'record':
            case 'file': {
                const id = mediaIdFromReference(element.url ?? '');
                return id ? { ...element, url: resolve(id) } : element;
            }

            default:
                return element;
        }
    });
}

function senderOf(world: MockWorld, message: MockMessage, groupId: number, roleOverride?: string) {
    const user = world.user(message.authorUin);
    const member = world.member(groupId, message.authorUin);

    return {
        senderNick: user?.nickname ?? '',
        senderCard: member?.card ?? '',
        senderRole: roleOverride ?? member?.role ?? 'member',
    };
}

export function groupMessageEvent(
    world: MockWorld,
    message: MockMessage,
    options: EventBuildOptions & { senderRole?: string } = { mediaUrl: (id) => id },
): GroupMessage {
    if (message.scope !== 'group' || message.groupId === undefined) {
        throw new Error(`message ${message.id} is not a group message`);
    }

    const group = world.requireGroup(message.groupId);

    return {
        kind: 'group_message',
        time: message.time,
        selfUin: world.botUin,
        groupId: group.groupId,
        groupName: group.name,
        senderUin: message.authorUin,
        ...senderOf(world, message, group.groupId, options.senderRole),
        msgSeq: message.msgSeq,
        msgId: message.msgId,
        elements: materializeElements(message.elements, options.mediaUrl),
    };
}

export function friendMessageEvent(
    world: MockWorld,
    message: MockMessage,
    options: EventBuildOptions = { mediaUrl: (id) => id },
): FriendMessage {
    if (message.scope !== 'private' || message.peerUin === undefined) {
        throw new Error(`message ${message.id} is not a private message`);
    }

    return {
        kind: 'friend_message',
        time: message.time,
        selfUin: world.botUin,
        senderUin: message.authorUin,
        peerUin: message.peerUin,
        senderUid: uidForUin(message.authorUin),
        senderNick: world.user(message.authorUin)?.nickname ?? '',
        msgSeq: message.msgSeq,
        ntMsgSeq: message.ntMsgSeq,
        clientSeq: message.clientSeq,
        sequenceAuthoritative: true,
        msgId: message.msgId,
        elements: materializeElements(message.elements, options.mediaUrl),
    };
}

export function tempMessageEvent(
    world: MockWorld,
    message: MockMessage,
    options: EventBuildOptions = { mediaUrl: (id) => id },
): TempMessage {
    if (
        message.scope !== 'temp' ||
        message.peerUin === undefined ||
        message.groupId === undefined
    ) {
        throw new Error(`message ${message.id} is not a temp message`);
    }

    return {
        kind: 'temp_message',
        time: message.time,
        selfUin: world.botUin,
        senderUin: message.authorUin,
        groupId: message.groupId,
        senderNick: world.user(message.authorUin)?.nickname ?? '',
        msgSeq: message.msgSeq,
        ntMsgSeq: message.ntMsgSeq,
        clientSeq: message.clientSeq,
        sequenceAuthoritative: true,
        elements: materializeElements(message.elements, options.mediaUrl),
    };
}
