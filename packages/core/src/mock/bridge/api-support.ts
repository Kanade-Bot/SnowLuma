import type { MessageElement, QQEventVariant } from '@snowluma/protocol/events';
import { MockNotFoundError, MockPermissionError, MockValidationError } from '../errors';
import { describeSource, mediaIdFromReference, mediaReference } from '../media/store';
import { nowSeconds } from '../world/guards';
import type {
    MockConversationRef,
    MockMediaOrigin,
    MockMediaRecord,
    MockMember,
} from '../world/types';
import type { MockWorld } from '../world/world';
import type { MockApiHost } from './mock-api-hub';

/** Every event minus the envelope `emitEvent` fills in. */
export type EventInput = QQEventVariant extends infer Event
    ? Event extends QQEventVariant
        ? Omit<Event, 'time' | 'selfUin'>
        : never
    : never;

/** Pushes an event through the OneBot pipeline exactly like a QQ packet would. */
export async function emitEvent(host: MockApiHost, event: EventInput): Promise<void> {
    await host.events.emit({ ...event, time: nowSeconds(), selfUin: host.world.botUin });
}

export function requireBotMember(world: MockWorld, groupId: number): MockMember {
    world.requireGroup(groupId);
    const member = world.botMember(groupId);

    if (!member) {
        throw new MockNotFoundError(`bot 不在群 ${groupId} 中`);
    }

    return member;
}

export function requireBotAdmin(world: MockWorld, groupId: number, action: string): MockMember {
    const member = requireBotMember(world, groupId);

    if (member.role === 'member') {
        throw new MockPermissionError(
            `权限不足：${action}需要群主或管理员，而 bot 在群 ${groupId} 中是普通成员`,
        );
    }

    return member;
}

export function requireBotOwner(world: MockWorld, groupId: number, action: string): MockMember {
    const member = requireBotMember(world, groupId);

    if (member.role !== 'owner') {
        throw new MockPermissionError(
            `权限不足：${action}只有群主可以执行，而 bot 在群 ${groupId} 中是${member.role === 'admin' ? '管理员' : '普通成员'}`,
        );
    }

    return member;
}

/** An admin may act on ordinary members only; the owner on everyone but itself. */
export function assertOutranks(
    world: MockWorld,
    groupId: number,
    targetUin: number,
    action: string,
): void {
    const group = world.requireGroup(groupId);
    const target = world.member(groupId, targetUin);

    if (!target) {
        throw new MockNotFoundError(`用户 ${targetUin} 不是群 ${groupId} 的成员`);
    }

    if (targetUin === world.botUin) {
        throw new MockValidationError(`不能对自己执行 ${action}`);
    }

    if (!world.outranks(group, world.botUin, targetUin)) {
        throw new MockPermissionError(
            `权限不足：bot 无法${action}${target.role === 'owner' ? '群主' : target.role === 'admin' ? '管理员' : '该成员'} ${targetUin}`,
        );
    }
}

/** Group card when set, else nickname, else the bare number. */
export function displayName(world: MockWorld, uin: number, groupId?: number): string {
    const card = groupId === undefined ? undefined : world.member(groupId, uin)?.card;

    return card || world.user(uin)?.nickname || String(uin);
}

export function mention(world: MockWorld, uin: number, groupId?: number): string {
    return `${displayName(world, uin, groupId)}(${uin})`;
}

/** Tester-facing grey line; never delivered to the bot. */
export function systemLine(host: MockApiHost, ref: MockConversationRef, text: string): void {
    host.world.appendSystemLine({
        scope: ref.kind,
        ...(ref.groupId !== undefined ? { groupId: ref.groupId } : {}),
        ...(ref.peerUin !== undefined ? { peerUin: ref.peerUin } : {}),
        text,
    });
}

export interface ResolvedMedia {
    elements: MessageElement[];
    origins: MockMediaOrigin[];
}

const MEDIA_LABEL: Record<string, string> = {
    image: '图片',
    record: '语音',
    video: '视频',
    file: '文件',
};

/**
 * Moves every media payload a bot sent into the media store and rewrites the
 * element to a `mock://media/<id>` reference, so neither the world document
 * nor SSE frames ever carry the bytes. A media element without a readable
 * source fails the whole send: real QQ rejects an upload it cannot read, and
 * the chat must not show as delivered something it cannot display.
 */
export async function resolveBotMedia(
    host: MockApiHost,
    elements: readonly MessageElement[],
): Promise<ResolvedMedia> {
    const origins: MockMediaOrigin[] = [];
    const output: MessageElement[] = [];

    for (const [index, element] of elements.entries()) {
        if (!isMediaElement(element)) {
            output.push(element);
            continue;
        }

        const source =
            element.type === 'image' ? element.url || element.imageUrl || '' : element.url || '';
        const stored = mediaIdFromReference(source);

        if (stored) {
            // A bot echoing a received segment: reuse the mock object as is.
            if (!host.world.mediaRecord(stored)) {
                throw new MockValidationError(
                    `消息第 ${index + 1} 个媒体引用了 mock 中不存在的媒体 ${stored}`,
                );
            }

            output.push(element);
            continue;
        }

        if (!source.trim()) {
            throw new MockValidationError(
                `消息第 ${index + 1} 个${MEDIA_LABEL[element.type]}没有可读取的源（只有指纹或 file_id），mock 无法取得内容`,
            );
        }

        const record = await host.media.importSource(source, { fileName: element.fileName });

        if (!host.world.mediaRecord(record.id)) {
            host.world.addMedia(record);
        }

        origins.push({ index, source: describeSource(source), mediaId: record.id });
        output.push(rewriteMedia(element, mediaReference(record.id), record));
    }

    return { elements: output, origins };
}

function isMediaElement(
    element: MessageElement,
): element is Extract<MessageElement, { type: 'image' | 'record' | 'video' | 'file' }> {
    return (
        element.type === 'image' ||
        element.type === 'record' ||
        element.type === 'video' ||
        element.type === 'file'
    );
}

function rewriteMedia(
    element: Extract<MessageElement, { type: 'image' | 'record' | 'video' | 'file' }>,
    reference: string,
    record: MockMediaRecord,
): MessageElement {
    const fileName = element.fileName || record.fileName || undefined;

    if (element.type === 'image') {
        return { ...element, imageUrl: reference, url: undefined, fileName, fileSize: record.size };
    }

    return { ...element, url: reference, fileName, fileSize: record.size };
}
