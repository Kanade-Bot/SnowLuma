import type { MessageElement } from '@snowluma/protocol/events';
import { CQ_REGEX, parseCQParams, segmentToElement } from '@snowluma/onebot/message-parser';
import { MockNotFoundError, MockValidationError } from '../errors';
import { onebotMessageId } from '../events/ids';
import { mediaIdFromReference, mediaReference } from '../media/store';
import { uidForUin } from '../world/identity-sync';
import { isRecord } from '../world/guards';
import type { MockConversationRef, MockMessage } from '../world/types';
import type { MockWorld } from '../world/world';

export interface MockSegment {
    type: string;
    data?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface ToElementsContext {
    world: MockWorld;
    /** Persists inline media so the bot can download it. */
    importMedia: (source: string, hint: { fileName: string }) => Promise<string>;
    conversation: MockConversationRef;
}

const MEDIA_TYPES = new Set(['image', 'record', 'video', 'file']);
/** Segments whose OneBot parsing needs a signing service or the forward API. */
const UNSUPPORTED_SEGMENTS: Record<string, string> = {
    node: '合并转发（node）在 mock 中暂不支持',
    music: '音乐卡片需要外部签名服务，mock 中暂不支持',
};

function isSegment(value: unknown): value is MockSegment {
    return isRecord(value) && typeof value.type === 'string' && value.type.trim() !== '';
}

function payload(segment: MockSegment): Record<string, unknown> {
    const { type: _type, data, ...topLevel } = segment;

    if (!isRecord(data)) {
        return { ...topLevel };
    }

    // `json` is the one segment whose `data` is a string, not an object.
    return { ...topLevel, ...data };
}

function unescapeCq(text: string): string {
    return text
        .replaceAll('&#91;', '[')
        .replaceAll('&#93;', ']')
        .replaceAll('&#44;', ',')
        .replaceAll('&amp;', '&');
}

/** Parses a CQ-code string into segments. Everything outside codes is text. */
export function parseCqString(message: string): MockSegment[] {
    const segments: MockSegment[] = [];
    CQ_REGEX.lastIndex = 0;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = CQ_REGEX.exec(message)) !== null) {
        const text = unescapeCq(message.slice(cursor, match.index));

        if (text) {
            segments.push({ type: 'text', data: { text } });
        }

        segments.push({ type: match[1]!, data: parseCQParams(match[2] ?? '') });
        cursor = match.index + match[0].length;
    }

    const tail = unescapeCq(message.slice(cursor));

    if (tail) {
        segments.push({ type: 'text', data: { text: tail } });
    }

    return segments;
}

/** Accepts a segment array/object, a CQ string, or plain text. */
export function toSegments(content: unknown, autoEscape = false): MockSegment[] {
    if (typeof content === 'string') {
        if (!autoEscape && content.includes('[CQ:')) {
            return parseCqString(content);
        }

        return content ? [{ type: 'text', data: { text: content } }] : [];
    }

    if (isSegment(content)) {
        return [content];
    }

    if (Array.isArray(content) && content.every(isSegment)) {
        return content;
    }

    throw new MockValidationError('消息内容必须是字符串、段对象或段数组');
}

function replySequence(message: MockMessage): number {
    return message.scope === 'private' ? (message.ntMsgSeq ?? message.msgSeq) : message.msgSeq;
}

/** The message a `reply` segment points at, by OneBot id or by mock id. */
function findReplyTarget(ctx: ToElementsContext, id: string | number): MockMessage {
    const key = ctx.world.entryKey({ scope: ctx.conversation.kind, ...ctx.conversation });
    const candidates = ctx.world
        .conversationEntries(key)
        .filter((entry) => entry.kind === 'message');
    const wanted = typeof id === 'string' ? id.trim() : String(id);
    const found =
        candidates.find((entry) => entry.id === wanted) ??
        candidates.find(
            (entry) =>
                entry.kind === 'message' &&
                wanted !== '' &&
                String(onebotMessageId(entry)) === wanted,
        );

    if (!found || found.kind !== 'message') {
        throw new MockNotFoundError(
            `找不到回复目标 ${id}：只能回复当前会话中 mock 已知的消息（message_id 或消息 id）`,
        );
    }

    return found;
}

function replyElement(ctx: ToElementsContext, id: string | number): MessageElement {
    const target = findReplyTarget(ctx, id);

    return {
        type: 'reply',
        replySeq: replySequence(target),
        replyMessageId: onebotMessageId(target),
        replySenderUin: target.authorUin,
        replyTime: target.time,
        replyRandom: target.msgId,
    };
}

function atElement(ctx: ToElementsContext, data: Record<string, unknown>): MessageElement {
    const qq = String(data.qq ?? '').trim();

    if (qq === 'all') {
        return { type: 'at', targetUin: 0, uid: 'all', text: '@全体成员 ' };
    }

    const uin = Number(qq);

    if (!Number.isSafeInteger(uin) || uin <= 0) {
        throw new MockValidationError(`at 段的 qq 无效：${qq || '（空）'}`);
    }

    const user = ctx.world.user(uin);

    if (!user) {
        throw new MockValidationError(`mock 世界中不存在用户 ${uin}，无法 @`);
    }

    const member =
        ctx.conversation.groupId === undefined
            ? undefined
            : ctx.world.member(ctx.conversation.groupId, uin);
    const name =
        typeof data.name === 'string' && data.name.trim()
            ? data.name.trim()
            : member?.card || user.nickname;

    return { type: 'at', targetUin: uin, uid: uidForUin(uin), text: `@${name} ` };
}

async function mediaElement(
    ctx: ToElementsContext,
    type: 'image' | 'record' | 'video' | 'file',
    data: Record<string, unknown>,
): Promise<MessageElement> {
    const raw = [data.file, data.url, data.path, data.media].find(
        (entry) => typeof entry === 'string' && entry.trim(),
    );
    const source = typeof raw === 'string' ? raw.trim() : '';

    if (!source) {
        throw new MockValidationError(`${type} 段缺少 file / url`);
    }

    const fileName = [data.name, data.filename, data.fileName].find(
        (entry): entry is string => typeof entry === 'string' && entry.trim() !== '',
    );
    const stored = mediaIdFromReference(source);
    // Remote URLs stay remote: the bot downloads from the origin, as with QQ's CDN.
    const reference = stored
        ? mediaReference(stored)
        : /^https?:\/\//i.test(source)
          ? source
          : mediaReference(await ctx.importMedia(source, { fileName: fileName ?? '' }));
    const id = mediaIdFromReference(reference);
    const record = id ? ctx.world.mediaRecord(id) : undefined;

    if (id && !record) {
        throw new MockNotFoundError(`mock 世界中不存在媒体 ${id}`);
    }

    const size = record?.size ?? 0;
    const name = fileName ?? record?.fileName;

    switch (type) {
        case 'image':
            return {
                type: 'image',
                imageUrl: reference,
                ...(name ? { fileName: name } : {}),
                ...(size ? { fileSize: size } : {}),
                subType: 0,
            };
        case 'record':
            return {
                type: 'record',
                url: reference,
                ...(name ? { fileName: name } : {}),
                ...(size ? { fileSize: size } : {}),
            };

        case 'video': {
            const thumb = typeof data.thumb === 'string' ? data.thumb.trim() : '';
            return {
                type: 'video',
                url: reference,
                ...(name ? { fileName: name } : {}),
                ...(size ? { fileSize: size } : {}),
                ...(thumb ? { thumbUrl: thumb } : {}),
            };
        }

        case 'file':
            return {
                type: 'file',
                url: reference,
                ...(name ? { fileName: name } : {}),
                ...(size ? { fileSize: size } : {}),
                ...(id ? { fileId: id } : {}),
            };
    }
}

/**
 * Converts what the tester submits into the elements a QQ packet would
 * carry. Everything that is plain OneBot vocabulary goes through the real
 * parser so the bot sees exactly what a send would produce; reply, at and
 * media are resolved against the world first.
 */
export async function segmentsToElements(
    content: unknown,
    ctx: ToElementsContext,
    options: { autoEscape?: boolean; replyTo?: string } = {},
): Promise<MessageElement[]> {
    const elements: MessageElement[] = [];

    if (options.replyTo) {
        elements.push(replyElement(ctx, options.replyTo));
    }

    for (const segment of toSegments(content, options.autoEscape)) {
        const type = segment.type.trim().toLowerCase();
        const data = payload(segment);

        if (UNSUPPORTED_SEGMENTS[type]) {
            throw new MockValidationError(UNSUPPORTED_SEGMENTS[type]);
        }

        if (type === 'text' && typeof data.text === 'string' && data.text === '') {
            continue;
        }

        if (type === 'reply') {
            elements.push(replyElement(ctx, String(data.id ?? '')));
            continue;
        }

        if (type === 'at') {
            elements.push(atElement(ctx, data));
            continue;
        }

        if (MEDIA_TYPES.has(type)) {
            elements.push(await mediaElement(ctx, type as 'image', data));
            continue;
        }

        const element = await segmentToElement(type, data);

        if (element) {
            elements.push(element);
        }
    }

    if (elements.length === 0) {
        throw new MockValidationError('消息内容为空');
    }

    return elements;
}
