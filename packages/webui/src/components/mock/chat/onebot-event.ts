import type { MockMessage, MockSegment } from '@/lib/api/mock-types';
import type { MessageElement } from '@/lib/api/mock-element';
import { elementsToCq } from './cq-code';

export interface OneBotEventContext {
    botUin: number;
    /** Group name for the group event envelope; omitted for private and temp chats. */
    groupName?: string;
    /** Base the bot downloads `mock://media/<id>` references from. */
    mediaBase?: string;
}

interface SegmentData {
    [field: string]: unknown;
}

function stringField(element: MessageElement, field: string): string {
    const value = element[field];

    return typeof value === 'string' ? value : '';
}

function numberField(element: MessageElement, field: string): number | undefined {
    const value = element[field];

    return typeof value === 'number' ? value : undefined;
}

function segment(type: string, data: SegmentData): MockSegment {
    return { type, data };
}

function mediaUrl(reference: string, mediaBase: string | undefined): string {
    const scheme = 'mock://media/';

    if (reference.startsWith(scheme) && mediaBase) {
        return `${mediaBase.replace(/\/+$/, '')}/mock-media/${reference.slice(scheme.length)}`;
    }

    return reference;
}

/**
 * Protocol elements as the OneBot event carries them. It follows the real
 * receive-side codecs for the common types, but it is an approximation: media
 * URLs are resolved from the stored reference and unknown types become empty
 * segments, so the event the bot actually received may differ in detail.
 */
export function elementsToOneBotSegments(
    elements: readonly MessageElement[],
    options: { mediaBase?: string } = {},
): MockSegment[] {
    const result: MockSegment[] = [];
    const base = options.mediaBase;

    for (const element of elements) {
        switch (element.type) {
            case 'text':
                result.push(segment('text', { text: stringField(element, 'text') }));
                break;
            case 'face':
                result.push(segment('face', { id: String(numberField(element, 'faceId') ?? 0) }));
                break;

            case 'at': {
                const qq =
                    element.uid === 'all' || element.targetUin === 0
                        ? 'all'
                        : String(numberField(element, 'targetUin') ?? 0);
                result.push(segment('at', { qq }));
                break;
            }

            case 'reply': {
                const id = element.replyMessageId;

                if (typeof id === 'number' || typeof id === 'string') {
                    result.push(segment('reply', { id: String(id) }));
                }

                break;
            }

            case 'image': {
                const source = (
                    stringField(element, 'imageUrl') || stringField(element, 'url')
                ).trim();
                const md5 = stringField(element, 'md5Hex');
                result.push(
                    segment('image', {
                        url: mediaUrl(source, base),
                        file:
                            stringField(element, 'fileId') ||
                            (md5 ? `${md5.toLowerCase()}.png` : '') ||
                            source,
                        sub_type: numberField(element, 'subType') ?? 0,
                        summary: stringField(element, 'summary'),
                    }),
                );
                break;
            }

            case 'record':
            case 'video':
                result.push(
                    segment(element.type, {
                        file: stringField(element, 'fileName') || stringField(element, 'fileId'),
                        url: mediaUrl(stringField(element, 'url'), base),
                    }),
                );
                break;

            case 'file': {
                const fileName = stringField(element, 'fileName');
                const fileId = stringField(element, 'fileId');
                const fileSize = numberField(element, 'fileSize') ?? 0;
                result.push(
                    segment('file', {
                        file: fileName,
                        file_id: fileId,
                        file_size: fileSize,
                        name: fileName,
                        size: fileSize,
                        id: fileId,
                        url: mediaUrl(stringField(element, 'url'), base),
                        file_hash: stringField(element, 'fileHash'),
                    }),
                );
                break;
            }

            case 'json':
                result.push(segment('json', { data: stringField(element, 'text') }));
                break;
            case 'xml':
                result.push(
                    segment('xml', {
                        data: stringField(element, 'text'),
                        resid: numberField(element, 'subType') ?? 35,
                    }),
                );
                break;

            case 'mface': {
                const emojiId = stringField(element, 'emojiId');
                result.push(
                    segment('image', {
                        file: emojiId ? `${emojiId.slice(0, 2)}-${emojiId}.gif` : '',
                        url: emojiId
                            ? `https://gxh.vip.qq.com/club/item/parcel/item/${emojiId.slice(0, 2)}/${emojiId}/raw300.gif`
                            : '',
                        summary: stringField(element, 'text'),
                        sub_type: 0,
                        emoji_id: emojiId,
                        emoji_package_id: numberField(element, 'emojiPackageId') ?? 0,
                        key: stringField(element, 'emojiKey'),
                    }),
                );
                break;
            }

            case 'poke':
                result.push(segment('poke', { type: numberField(element, 'subType') ?? 0 }));
                break;
            case 'forward':
                result.push(segment('forward', { id: stringField(element, 'resId') }));
                break;

            case 'markdown': {
                const content = stringField(element, 'text');
                result.push(segment('markdown', { content }));

                // The real converter repeats markdown as text for clients without markdown support.
                if (content) {
                    result.push(segment('text', { text: content }));
                }

                break;
            }

            default:
                result.push(segment(element.type, {}));
                break;
        }
    }

    return result;
}

export interface OneBotMessageEvent {
    time: number;
    self_id: number;
    post_type: 'message' | 'message_sent';
    message_type: 'group' | 'private';
    sub_type: 'friend' | 'group' | 'normal';
    message_id: number;
    message_seq: number;
    group_id?: number;
    group_name?: string;
    user_id: number;
    target_id?: number;
    message: MockSegment[];
    raw_message: string;
    font: 0;
    sender: {
        user_id: number;
        nickname: string;
        card?: string;
        role?: string;
        sex: 'unknown';
        age: 0;
        group_id?: number;
    };
    anonymous?: null;
}

/**
 * An OneBot-shaped message event for what the bot received for this entry.
 * Built on the client from the stored entry, so it approximates the real
 * event: media URLs and ids may differ from what the adapter actually sent.
 */
export function synthesizeOneBotEvent(
    entry: MockMessage,
    context: OneBotEventContext,
): OneBotMessageEvent {
    const message = elementsToOneBotSegments(entry.elements, { mediaBase: context.mediaBase });
    const isSelf = entry.authorUin === context.botUin;
    const scope =
        entry.scope === 'group'
            ? { kind: 'group' as const, groupId: entry.groupId ?? 0 }
            : entry.scope === 'temp'
              ? { kind: 'temp' as const, groupId: entry.groupId }
              : { kind: 'private' as const };

    const sender: OneBotMessageEvent['sender'] = {
        user_id: entry.authorUin,
        nickname: entry.author?.nickname ?? '',
        sex: 'unknown',
        age: 0,
    };

    const event: OneBotMessageEvent = {
        time: entry.time,
        self_id: context.botUin,
        post_type: isSelf ? 'message_sent' : 'message',
        message_type: scope.kind === 'group' ? 'group' : 'private',
        sub_type: scope.kind === 'group' ? 'normal' : scope.kind === 'temp' ? 'group' : 'friend',
        message_id: entry.onebotMessageId,
        message_seq: entry.msgSeq,
        user_id: entry.authorUin,
        message,
        raw_message: elementsToCq(entry.elements),
        font: 0,
        sender,
    };

    if (scope.kind === 'group') {
        event.group_id = scope.groupId;

        if (context.groupName) {
            event.group_name = context.groupName;
        }

        sender.card = entry.author?.card ?? '';
        sender.role = entry.author?.role ?? 'member';
        event.anonymous = null;
    } else if (scope.kind === 'temp') {
        if (scope.groupId !== undefined) {
            sender.group_id = scope.groupId;
        }
    } else if (isSelf && entry.peerUin !== undefined && entry.peerUin !== context.botUin) {
        event.target_id = entry.peerUin;
    }

    return event;
}
