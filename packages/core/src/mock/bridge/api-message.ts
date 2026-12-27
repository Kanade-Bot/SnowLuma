import type { MessageElement } from '@snowluma/protocol/events';
import type { SendMessageReceipt } from '../../bridge/bridge';
import type { MessageApi } from '../../bridge/apis/message';
import { MockNotFoundError, MockPermissionError, MockValidationError } from '../errors';
import { groupMessageEvent } from '../events/build';
import { nowSeconds } from '../world/guards';
import type { MockMessage } from '../world/types';
import { mention, requireBotMember, resolveBotMedia, systemLine } from './api-support';
import type { MockApiHost } from './mock-api-hub';

function receipt(message: MockMessage): SendMessageReceipt {
    // Same arithmetic as the real send path: the random's low 31 bits, or the
    // sequence when they are all zero.
    const random = message.msgId;
    const sequence = message.scope === 'group' ? message.msgSeq : (message.ntMsgSeq ?? 0);

    return {
        messageId: random & 0x7fffffff || sequence,
        sequence,
        clientSequence: message.clientSeq ?? 0,
        random,
        timestamp: message.time,
    };
}

function assertCanSpeak(host: MockApiHost, groupId: number): void {
    const group = host.world.requireGroup(groupId);
    const member = requireBotMember(host.world, groupId);

    if (host.world.isGroupAllMuted(group) && member.role === 'member') {
        throw new MockPermissionError(`群 ${groupId} 已开启全员禁言，普通成员无法发言`);
    }

    if (host.world.isMuted(member)) {
        throw new MockPermissionError(`bot 在群 ${groupId} 中已被禁言`);
    }
}

async function sendGroup(
    host: MockApiHost,
    groupId: number,
    elements: MessageElement[],
): Promise<SendMessageReceipt> {
    if (elements.length === 0) {
        throw new MockValidationError('message is empty');
    }

    assertCanSpeak(host, groupId);
    const { elements: stored, origins } = await resolveBotMedia(host, elements);
    const message = host.world.appendMessage({
        scope: 'group',
        groupId,
        authorUin: host.world.botUin,
        elements: stored,
        time: nowSeconds(),
        msgId: host.nextMessageRandom(),
    });
    host.world.attachMediaOrigins(message.id, origins);

    // OneBot synthesizes no `message_sent` for group sends: it relies on the
    // account's own message coming back through the bridge, as QQ's sync does.
    await host.events.emit(
        groupMessageEvent(host.world, message, { mediaUrl: (id) => host.media.publicUrl(id) }),
    );
    return receipt(message);
}

async function sendPrivate(
    host: MockApiHost,
    userUin: number,
    elements: MessageElement[],
): Promise<SendMessageReceipt> {
    if (elements.length === 0) {
        throw new MockValidationError('message is empty');
    }

    const peer = host.world.requireUser(userUin);

    if (userUin !== host.world.botUin && !peer.isFriend) {
        throw new MockPermissionError(
            `bot 与 ${mention(host.world, userUin)} 不是好友，无法发送私聊消息`,
        );
    }

    const { elements: stored, origins } = await resolveBotMedia(host, elements);
    const message = host.world.appendMessage({
        scope: 'private',
        peerUin: userUin,
        authorUin: host.world.botUin,
        elements: stored,
        time: nowSeconds(),
        msgId: host.nextMessageRandom(),
    });
    host.world.attachMediaOrigins(message.id, origins);
    // No echo: OneBot reports private sends itself and would only deduplicate one.
    return receipt(message);
}

async function sendGroupTempMessage(
    host: MockApiHost,
    userUin: number,
    groupUin: number,
    elements: MessageElement[],
): Promise<SendMessageReceipt> {
    if (elements.length === 0) {
        throw new MockValidationError('message is empty');
    }

    requireBotMember(host.world, groupUin);
    host.world.requireUser(userUin);

    if (!host.world.member(groupUin, userUin)) {
        throw new MockNotFoundError(`用户 ${userUin} 不是群 ${groupUin} 的成员，无法发起临时会话`);
    }

    const { elements: stored, origins } = await resolveBotMedia(host, elements);
    const message = host.world.appendMessage({
        scope: 'temp',
        peerUin: userUin,
        groupId: groupUin,
        authorUin: host.world.botUin,
        elements: stored,
        time: nowSeconds(),
        msgId: host.nextMessageRandom(),
    });
    host.world.attachMediaOrigins(message.id, origins);
    // A temp echo would be keyed on the bot's own uin by the converter, so none is sent.
    return receipt(message);
}

async function recallGroup(host: MockApiHost, groupId: number, sequence: number): Promise<void> {
    const member = requireBotMember(host.world, groupId);
    const message = host.world.findGroupMessage(groupId, sequence);

    if (!message) {
        throw new MockNotFoundError(`群 ${groupId} 中不存在序列为 ${sequence} 的消息`);
    }

    if (message.recalled) {
        throw new MockValidationError(`群 ${groupId} 序列为 ${sequence} 的消息已被撤回`);
    }

    if (message.authorUin !== host.world.botUin && member.role === 'member') {
        throw new MockPermissionError('权限不足：普通成员只能撤回自己的消息');
    }

    host.world.markRecalled(message.id, host.world.botUin);
    systemLine(
        host,
        { kind: 'group', groupId },
        `${mention(host.world, host.world.botUin, groupId)} 撤回了 ${mention(host.world, message.authorUin, groupId)} 的消息`,
    );
    await host.events.emit({
        kind: 'group_recall',
        time: nowSeconds(),
        selfUin: host.world.botUin,
        groupId,
        operatorUin: host.world.botUin,
        authorUin: message.authorUin,
        msgSeq: sequence,
    });
}

async function recallPrivate(
    host: MockApiHost,
    userUin: number,
    clientSeq: number,
    msgSeq: number,
    random: number,
    _timestamp: number,
): Promise<void> {
    const botUin = host.world.botUin;
    const message =
        host.world.findPrivateMessage(userUin, 'private', {
            authorUin: botUin,
            clientSeq,
            random,
        }) ??
        host.world.findPrivateMessage(userUin, 'private', { authorUin: botUin, clientSeq }) ??
        host.world.findPrivateMessage(userUin, 'private', { authorUin: botUin, msgSeq });

    if (!message) {
        throw new MockNotFoundError(
            `找不到 bot 发给 ${userUin} 的消息（clientSeq=${clientSeq} msgSeq=${msgSeq}）`,
        );
    }

    if (message.recalled) {
        throw new MockValidationError('该消息已被撤回');
    }

    host.world.markRecalled(message.id, botUin);
    systemLine(
        host,
        { kind: 'private', peerUin: userUin },
        `${mention(host.world, botUin)} 撤回了一条消息`,
    );
    // The recall is keyed on the sender-local sequence the send receipt returned.
    await host.events.emit({
        kind: 'friend_recall',
        time: nowSeconds(),
        selfUin: botUin,
        userUin,
        msgSeq: message.clientSeq ?? message.msgSeq,
        clientSeq: message.clientSeq ?? message.msgSeq,
        recalledBySelf: true,
    });
}

function noOp(): Promise<void> {
    return Promise.resolve();
}

export function mockMessageApi(host: MockApiHost) {
    return {
        sendGroup: (groupId: number, elements: MessageElement[]) =>
            sendGroup(host, groupId, elements),
        sendPrivate: (userUin: number, elements: MessageElement[]) =>
            sendPrivate(host, userUin, elements),
        sendGroupTempMessage: (userUin: number, groupUin: number, elements: MessageElement[]) =>
            sendGroupTempMessage(host, userUin, groupUin, elements),
        recallGroup: (groupId: number, sequence: number) => recallGroup(host, groupId, sequence),
        recallPrivate: (
            userUin: number,
            clientSeq: number,
            msgSeq: number,
            random: number,
            timestamp: number,
        ) => recallPrivate(host, userUin, clientSeq, msgSeq, random, timestamp),
        markGroupRead: noOp,
        markPrivateRead: noOp,
        markAllRead: noOp,
    } satisfies Partial<MessageApi>;
}
