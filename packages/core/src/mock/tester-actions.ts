import type { MessageElement } from '@snowluma/protocol/events';
import { friendMessageEvent, groupMessageEvent, tempMessageEvent } from './events/build';
import { MockNotFoundError, MockPermissionError, MockValidationError } from './errors';
import type { MockRuntime } from './runtime';
import { nowSeconds } from './world/guards';
import { onebotRequestFlag, uidForUin } from './world/identity-sync';
import { MUTE_PERMANENT } from './world/types';
import type { MockConversationRef, MockMember, MockMessage, MockRole } from './world/types';
import type { MockWorld } from './world/world';

/**
 * Everything the tester does in the WebUI. The tester is the god view: no
 * permission check blocks a virtual user, but the operator chosen in the UI
 * is what the bot sees in the resulting event and system line.
 */

function refOfEntry(
    world: MockWorld,
    entry: { scope: 'group' | 'private' | 'temp'; groupId?: number; peerUin?: number },
): MockConversationRef {
    return world.refOfMessage(entry);
}

function requireMember(world: MockWorld, groupId: number, uin: number): MockMember {
    const member = world.member(groupId, uin);

    if (!member) {
        throw new MockNotFoundError(`用户 ${uin} 不是群 ${groupId} 的成员`);
    }

    return member;
}

function nameOf(world: MockWorld, uin: number, groupId?: number): string {
    const card = groupId === undefined ? undefined : world.member(groupId, uin)?.card;
    return card || world.user(uin)?.nickname || String(uin);
}

function system(rt: MockRuntime, ref: MockConversationRef, text: string): void {
    rt.world.appendSystemLine({
        scope: ref.kind,
        ...(ref.groupId !== undefined ? { groupId: ref.groupId } : {}),
        ...(ref.peerUin !== undefined ? { peerUin: ref.peerUin } : {}),
        text,
    });
}

// ── Messages ─────────────────────────────────────────────────────────────────

export interface SendAsUserInput {
    conversation: MockConversationRef;
    authorUin: number;
    elements: MessageElement[];
    /** Overrides the role the group event reports, to exercise role checks in bots. */
    senderRole?: MockRole;
}

export async function sendAsUser(rt: MockRuntime, input: SendAsUserInput): Promise<MockMessage> {
    const { world } = rt;
    world.requireUser(input.authorUin);

    if (input.authorUin === world.botUin) {
        throw new MockValidationError('不能以 bot 身份发言；bot 的消息由 bot 自己发送');
    }

    if (input.conversation.kind === 'group' && !world.botMember(input.conversation.groupId!)) {
        throw new MockValidationError(
            `bot 不在群 ${input.conversation.groupId} 中，消息不会被送达；请先把 bot 加入该群`,
        );
    }

    const message = world.appendMessage({
        scope: input.conversation.kind,
        ...(input.conversation.groupId !== undefined
            ? { groupId: input.conversation.groupId }
            : {}),
        ...(input.conversation.peerUin !== undefined
            ? { peerUin: input.conversation.peerUin }
            : {}),
        authorUin: input.authorUin,
        elements: input.elements,
        time: nowSeconds(),
    });
    const mediaUrl = (id: string) => rt.media.publicUrl(id);

    switch (message.scope) {
        case 'group':
            await rt.emit(
                groupMessageEvent(world, message, { mediaUrl, senderRole: input.senderRole }),
            );
            break;
        case 'private':
            await rt.emit(friendMessageEvent(world, message, { mediaUrl }));
            break;
        case 'temp':
            await rt.emit(tempMessageEvent(world, message, { mediaUrl }));
            break;
    }

    return message;
}

export async function recallAsUser(
    rt: MockRuntime,
    input: { messageId: string; operatorUin?: number },
): Promise<MockMessage> {
    const { world } = rt;
    const message = world.requireMessage(input.messageId);
    const ref = refOfEntry(world, message);

    if (message.recalled) {
        throw new MockValidationError('该消息已被撤回');
    }

    switch (message.scope) {
        case 'group': {
            const groupId = message.groupId!;
            const operator = input.operatorUin ?? message.authorUin;
            requireMember(world, groupId, operator);

            if (
                operator !== message.authorUin &&
                !world.outranks(world.requireGroup(groupId), operator, message.authorUin)
            ) {
                throw new MockPermissionError(
                    `权限不足：${nameOf(world, operator, groupId)} 无法撤回 ${nameOf(world, message.authorUin, groupId)} 的消息`,
                );
            }

            world.markRecalled(message.id, operator);
            system(
                rt,
                ref,
                `${nameOf(world, operator, groupId)} 撤回了 ${nameOf(world, message.authorUin, groupId)} 的消息`,
            );
            await rt.emit({
                kind: 'group_recall',
                time: nowSeconds(),
                selfUin: world.botUin,
                groupId,
                operatorUin: operator,
                authorUin: message.authorUin,
                msgSeq: message.msgSeq,
            });
            return world.requireMessage(message.id);
        }

        case 'private': {
            if (message.authorUin === world.botUin) {
                throw new MockValidationError('不能替 bot 撤回私聊消息；请让 bot 调用 delete_msg');
            }

            world.markRecalled(message.id, message.authorUin);
            await rt.emit({
                kind: 'friend_recall',
                time: nowSeconds(),
                selfUin: world.botUin,
                userUin: message.peerUin!,
                msgSeq: message.clientSeq ?? message.msgSeq,
                clientSeq: message.clientSeq ?? message.msgSeq,
                recalledBySelf: false,
            });
            return world.requireMessage(message.id);
        }

        case 'temp':
            // QQ has no temp-session recall push; the tester-side record is all there is.
            world.markRecalled(message.id, message.authorUin);
            system(
                rt,
                ref,
                `${nameOf(world, message.authorUin)} 撤回了一条消息（临时会话撤回不会通知 bot）`,
            );
            return world.requireMessage(message.id);
    }
}

export async function reactAsUser(
    rt: MockRuntime,
    input: { messageId: string; uin: number; emojiId: string; add: boolean },
): Promise<MockMessage> {
    const { world } = rt;
    const message = world.requireMessage(input.messageId);

    if (message.scope !== 'group') {
        throw new MockValidationError('表情回应只支持群消息');
    }

    world.requireUser(input.uin);
    const emojiId = input.emojiId.trim();

    if (!emojiId) {
        throw new MockValidationError('表情 id 不能为空');
    }

    const updated = world.setReaction(
        message.groupId!,
        message.msgSeq,
        emojiId,
        input.uin,
        input.add,
    );

    if (!updated) {
        throw new MockNotFoundError('消息不存在');
    }

    await rt.emit({
        kind: 'group_msg_emoji_like',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId: message.groupId!,
        operatorUin: input.uin,
        operatorUid: uidForUin(input.uin),
        msgSeq: message.msgSeq,
        emojiId,
        count: input.add ? 1 : 0,
        isAdd: input.add,
    });
    return updated;
}

export async function setEssenceAsUser(
    rt: MockRuntime,
    input: { messageId: string; operatorUin: number; set: boolean },
): Promise<MockMessage> {
    const { world } = rt;
    const message = world.requireMessage(input.messageId);

    if (message.scope !== 'group') {
        throw new MockValidationError('精华消息只支持群消息');
    }

    const groupId = message.groupId!;
    requireMember(world, groupId, input.operatorUin);
    const updated = world.setEssence(groupId, message.msgSeq, input.set, input.operatorUin);

    if (!updated) {
        throw new MockNotFoundError('消息不存在');
    }

    system(
        rt,
        { kind: 'group', groupId },
        input.set
            ? `${nameOf(world, input.operatorUin, groupId)} 将 ${nameOf(world, message.authorUin, groupId)} 的消息设为精华`
            : `${nameOf(world, input.operatorUin, groupId)} 取消了一条精华消息`,
    );
    await rt.emit({
        kind: 'group_essence',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        senderUin: message.authorUin,
        operatorUin: input.operatorUin,
        msgSeq: message.msgSeq,
        random: message.msgId,
        set: input.set,
    });
    return updated;
}

// ── Notices ──────────────────────────────────────────────────────────────────

const POKE = '戳一戳';

export async function pokeAsUser(
    rt: MockRuntime,
    input: { conversation: MockConversationRef; fromUin: number; targetUin?: number },
): Promise<void> {
    const { world } = rt;
    world.requireUser(input.fromUin);
    const target = input.targetUin ?? world.botUin;
    const line = `${nameOf(world, input.fromUin, input.conversation.groupId)} ${POKE}了 ${nameOf(world, target, input.conversation.groupId)}`;

    if (input.conversation.kind === 'group') {
        const groupId = input.conversation.groupId!;
        system(rt, input.conversation, line);
        await rt.emit({
            kind: 'group_poke',
            time: nowSeconds(),
            selfUin: world.botUin,
            groupId,
            userUin: input.fromUin,
            targetUin: target,
            action: POKE,
            suffix: '',
            actionImgUrl: '',
        });
        return;
    }

    if (input.conversation.kind === 'private') {
        system(rt, input.conversation, line);
        await rt.emit({
            kind: 'friend_poke',
            time: nowSeconds(),
            selfUin: world.botUin,
            peerUin: input.conversation.peerUin!,
            senderUin: input.fromUin,
            targetUin: target,
            action: POKE,
            suffix: '',
            actionImgUrl: '',
        });
        return;
    }

    throw new MockValidationError('临时会话不支持戳一戳');
}

export async function inputStatusAsUser(
    rt: MockRuntime,
    input: { peerUin: number; eventType: number },
): Promise<void> {
    const { world } = rt;
    world.requireUser(input.peerUin);
    const label =
        input.eventType === 3
            ? '正在录音'
            : input.eventType === 1
              ? '正在输入'
              : `状态 ${input.eventType}`;
    system(
        rt,
        { kind: 'private', peerUin: input.peerUin },
        `${nameOf(world, input.peerUin)} 的输入状态变为「${label}」`,
    );
    await rt.emit({
        kind: 'friend_input_status',
        time: nowSeconds(),
        selfUin: world.botUin,
        userUin: input.peerUin,
        userUid: uidForUin(input.peerUin),
        eventType: input.eventType,
        statusText: label,
    });
}

export async function profileLikeAsUser(
    rt: MockRuntime,
    input: { fromUin: number; times: number },
): Promise<void> {
    const { world } = rt;
    const user = world.requireUser(input.fromUin);

    if (!Number.isSafeInteger(input.times) || input.times < 1 || input.times > 20) {
        throw new MockValidationError(`点赞次数必须是 1～20 的整数：${input.times}`);
    }

    system(
        rt,
        { kind: 'private', peerUin: input.fromUin },
        `${nameOf(world, input.fromUin)} 给 bot 的名片点了 ${input.times} 个赞`,
    );
    await rt.emit({
        kind: 'friend_profile_like',
        time: nowSeconds(),
        selfUin: world.botUin,
        operatorUin: input.fromUin,
        operatorNick: user.nickname,
        times: input.times,
    });
}

// ── Group membership and moderation ──────────────────────────────────────────

export async function memberJoin(
    rt: MockRuntime,
    input: { groupId: number; uin: number; operatorUin?: number; joinType: 'approve' | 'invite' },
): Promise<void> {
    const { world } = rt;
    const groupId = input.groupId;
    const operator = input.operatorUin ?? input.uin;
    world.addMember(groupId, input.uin);
    const invitor = input.joinType === 'invite' ? operator : undefined;
    system(
        rt,
        { kind: 'group', groupId },
        input.joinType === 'invite'
            ? `${nameOf(world, operator, groupId)} 邀请 ${nameOf(world, input.uin)} 加入了群聊`
            : `${nameOf(world, input.uin)} 加入了群聊（由 ${nameOf(world, operator, groupId)} 审核通过）`,
    );
    await rt.emit({
        kind: 'group_member_join',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        userUin: input.uin,
        userUid: uidForUin(input.uin),
        operatorUin: operator,
        operatorUid: uidForUin(operator),
        ...(invitor !== undefined ? { invitorUin: invitor, invitorUid: uidForUin(invitor) } : {}),
        joinType: input.joinType,
    });
}

export async function memberLeave(
    rt: MockRuntime,
    input: { groupId: number; uin: number; leaveType: 'leave' | 'kick'; operatorUin?: number },
): Promise<void> {
    const { world } = rt;
    const groupId = input.groupId;
    requireMember(world, groupId, input.uin);
    const operator = input.leaveType === 'kick' ? (input.operatorUin ?? input.uin) : input.uin;

    if (input.leaveType === 'kick') {
        requireMember(world, groupId, operator);
    }

    system(
        rt,
        { kind: 'group', groupId },
        input.leaveType === 'kick'
            ? `${nameOf(world, operator, groupId)} 将 ${nameOf(world, input.uin, groupId)} 移出了群聊`
            : `${nameOf(world, input.uin, groupId)} 退出了群聊`,
    );

    // Removing the last member dissolves the group; the line above is already stored.
    world.removeMember(groupId, input.uin);
    await rt.emit({
        kind: 'group_member_leave',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        userUin: input.uin,
        userUid: uidForUin(input.uin),
        operatorUin: operator,
        operatorUid: uidForUin(operator),
        leaveType: input.leaveType,
    });
}

export async function disbandGroup(
    rt: MockRuntime,
    input: { groupId: number; operatorUin: number },
): Promise<void> {
    const { world } = rt;
    const group = world.requireGroup(input.groupId);
    const members = group.members.map((member) => member.uin);
    const leaver = input.operatorUin;
    system(
        rt,
        { kind: 'group', groupId: group.groupId },
        `${nameOf(world, leaver, group.groupId)} 解散了群聊「${group.name}」`,
    );
    world.removeGroup(group.groupId);

    for (const uin of members) {
        await rt.emit({
            kind: 'group_member_leave',
            time: nowSeconds(),
            selfUin: world.botUin,
            groupId: group.groupId,
            userUin: uin,
            userUid: uidForUin(uin),
            operatorUin: leaver,
            operatorUid: uidForUin(leaver),
            leaveType: 'disband',
        });
    }
}

export function muteUntil(duration: number): number {
    if (!Number.isSafeInteger(duration) || duration < 0) {
        throw new MockValidationError(`禁言时长必须是非负整数秒：${duration}`);
    }

    if (duration === 0) {
        return 0;
    }

    return duration >= 30 * 86400 ? MUTE_PERMANENT : nowSeconds() + duration;
}

export async function muteMember(
    rt: MockRuntime,
    input: { groupId: number; uin: number; operatorUin: number; duration: number },
): Promise<void> {
    const { world } = rt;
    const groupId = input.groupId;
    requireMember(world, groupId, input.uin);
    requireMember(world, groupId, input.operatorUin);
    world.updateMember(groupId, input.uin, { shutUpUntil: muteUntil(input.duration) });
    system(
        rt,
        { kind: 'group', groupId },
        input.duration === 0
            ? `${nameOf(world, input.operatorUin, groupId)} 解除了 ${nameOf(world, input.uin, groupId)} 的禁言`
            : `${nameOf(world, input.operatorUin, groupId)} 禁言了 ${nameOf(world, input.uin, groupId)} ${describeDuration(input.duration)}`,
    );
    await rt.emit({
        kind: 'group_mute',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        userUin: input.uin,
        operatorUin: input.operatorUin,
        duration: input.duration,
    });
}

export async function muteAll(
    rt: MockRuntime,
    input: { groupId: number; enable: boolean; operatorUin: number },
): Promise<void> {
    const { world } = rt;
    const groupId = input.groupId;
    requireMember(world, groupId, input.operatorUin);
    world.setGroupMuteAll(groupId, input.enable ? MUTE_PERMANENT : 0);
    system(
        rt,
        { kind: 'group', groupId },
        input.enable
            ? `${nameOf(world, input.operatorUin, groupId)} 开启了全员禁言`
            : `${nameOf(world, input.operatorUin, groupId)} 关闭了全员禁言`,
    );
    await rt.emit({
        kind: 'group_mute',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        userUin: 0,
        operatorUin: input.operatorUin,
        duration: input.enable ? MUTE_PERMANENT : 0,
    });
}

function describeDuration(duration: number): string {
    if (duration >= 30 * 86400) {
        return '（永久）';
    }

    const minutes = Math.floor(duration / 60);
    const seconds = duration % 60;
    return minutes > 0 ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`;
}

export async function setAdminAsUser(
    rt: MockRuntime,
    input: { groupId: number; uin: number; enable: boolean; operatorUin: number },
): Promise<void> {
    const { world } = rt;
    const groupId = input.groupId;
    const target = requireMember(world, groupId, input.uin);
    requireMember(world, groupId, input.operatorUin);

    if (target.role === 'owner') {
        throw new MockValidationError('群主的角色请通过转让群主修改');
    }

    world.updateMember(groupId, input.uin, { role: input.enable ? 'admin' : 'member' });
    system(
        rt,
        { kind: 'group', groupId },
        input.enable
            ? `${nameOf(world, input.operatorUin, groupId)} 设置 ${nameOf(world, input.uin, groupId)} 为管理员`
            : `${nameOf(world, input.operatorUin, groupId)} 取消了 ${nameOf(world, input.uin, groupId)} 的管理员`,
    );
    await rt.emit({
        kind: 'group_admin',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        userUin: input.uin,
        set: input.enable,
    });
}

export async function cardChangeAsUser(
    rt: MockRuntime,
    input: { groupId: number; uin: number; card: string; operatorUin: number },
): Promise<void> {
    const { world } = rt;
    const groupId = input.groupId;
    const target = requireMember(world, groupId, input.uin);
    requireMember(world, groupId, input.operatorUin);
    world.updateMember(groupId, input.uin, { card: input.card });
    system(
        rt,
        { kind: 'group', groupId },
        `${nameOf(world, input.operatorUin, groupId)} 将 ${nameOf(world, input.uin)} 的群名片改为「${input.card}」`,
    );

    if (target.card === input.card) {
        return;
    }

    await rt.emit({
        kind: 'group_card_change',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        userUin: input.uin,
        cardOld: target.card,
        cardNew: input.card,
    });
}

export async function renameGroupAsUser(
    rt: MockRuntime,
    input: { groupId: number; name: string; operatorUin: number },
): Promise<void> {
    const { world } = rt;
    const groupId = input.groupId;
    const previous = world.requireGroup(groupId).name;
    requireMember(world, groupId, input.operatorUin);
    world.updateGroup(groupId, { name: input.name });
    system(
        rt,
        { kind: 'group', groupId },
        `${nameOf(world, input.operatorUin, groupId)} 将群名从「${previous}」改为「${input.name}」`,
    );
    await rt.emit({
        kind: 'group_name_change',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        operatorUin: input.operatorUin,
        name: input.name,
    });
}

export async function titleChangeAsUser(
    rt: MockRuntime,
    input: { groupId: number; uin: number; title: string; operatorUin: number },
): Promise<void> {
    const { world } = rt;
    const groupId = input.groupId;
    requireMember(world, groupId, input.uin);
    requireMember(world, groupId, input.operatorUin);
    world.updateMember(groupId, input.uin, { title: input.title });
    system(
        rt,
        { kind: 'group', groupId },
        input.title
            ? `${nameOf(world, input.operatorUin, groupId)} 给 ${nameOf(world, input.uin, groupId)} 设置了头衔「${input.title}」`
            : `${nameOf(world, input.operatorUin, groupId)} 取消了 ${nameOf(world, input.uin, groupId)} 的头衔`,
    );
    await rt.emit({
        kind: 'group_title_change',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId,
        userUin: input.uin,
        title: input.title,
    });
}

// ── Requests ─────────────────────────────────────────────────────────────────

export async function createFriendRequest(
    rt: MockRuntime,
    input: { fromUin: number; comment: string },
): Promise<void> {
    const { world } = rt;
    const request = world.addRequest({
        type: 'friend',
        fromUin: input.fromUin,
        comment: input.comment,
    });
    await rt.emit({
        kind: 'friend_request',
        time: nowSeconds(),
        selfUin: world.botUin,
        fromUin: input.fromUin,
        fromUid: uidForUin(input.fromUin),
        message: request.comment,
        flag: request.flag,
    });
}

export async function createGroupRequest(
    rt: MockRuntime,
    input: { type: 'add' | 'invite'; fromUin: number; groupId: number; comment: string },
): Promise<void> {
    const { world } = rt;
    const request = world.addRequest({
        type: input.type === 'add' ? 'group_add' : 'group_invite',
        fromUin: input.fromUin,
        groupId: input.groupId,
        comment: input.comment,
    });
    await rt.emit({
        kind: 'group_invite',
        time: nowSeconds(),
        selfUin: world.botUin,
        groupId: input.groupId,
        fromUin: input.fromUin,
        fromUid: uidForUin(input.fromUin),
        ...(input.type === 'invite'
            ? { invitedUin: world.botUin, invitedUid: uidForUin(world.botUin) }
            : {}),
        subType: input.type,
        message: request.comment,
        flag: onebotRequestFlag(request),
    });
}

/** The tester approving or rejecting instead of the bot. */
export async function resolveRequestAsTester(
    rt: MockRuntime,
    input: { flag: string; approve: boolean; reason?: string },
): Promise<void> {
    const { world } = rt;
    const request = world.request(input.flag);

    if (!request) {
        throw new MockNotFoundError(`mock 世界中不存在请求 ${input.flag}`);
    }

    if (request.status !== 'pending') {
        throw new MockValidationError(`请求 ${input.flag} 已经处理过（${request.status}）`);
    }

    const from = request.fromUin;
    world.setRequestStatus(
        request.flag,
        input.approve ? 'approved' : 'rejected',
        'tester',
        input.reason,
    );

    if (!input.approve) {
        return;
    }

    switch (request.type) {
        case 'friend':
            world.setFriend(from, true);
            system(
                rt,
                { kind: 'private', peerUin: from },
                `测试者通过了 ${nameOf(world, from)} 的好友申请`,
            );
            await rt.emit({
                kind: 'friend_add',
                time: nowSeconds(),
                selfUin: world.botUin,
                userUin: from,
            });
            return;

        case 'group_add': {
            const groupId = request.groupId!;
            const approver = world.requireGroup(groupId).ownerUin;
            world.addMember(groupId, from);
            system(
                rt,
                { kind: 'group', groupId },
                `${nameOf(world, from)} 加入了群聊（测试者审核通过）`,
            );
            await rt.emit({
                kind: 'group_member_join',
                time: nowSeconds(),
                selfUin: world.botUin,
                groupId,
                userUin: from,
                userUid: uidForUin(from),
                operatorUin: approver,
                operatorUid: uidForUin(approver),
                joinType: 'approve',
            });
            return;
        }

        case 'group_invite': {
            const groupId = request.groupId!;
            world.addMember(groupId, world.botUin);
            system(
                rt,
                { kind: 'group', groupId },
                `bot 接受了 ${nameOf(world, from, groupId)} 的邀请加入了群聊（测试者操作）`,
            );
            await rt.emit({
                kind: 'group_member_join',
                time: nowSeconds(),
                selfUin: world.botUin,
                groupId,
                userUin: world.botUin,
                userUid: uidForUin(world.botUin),
                operatorUin: from,
                operatorUid: uidForUin(from),
                invitorUin: from,
                invitorUid: uidForUin(from),
                joinType: 'invite',
            });
        }
    }
}
