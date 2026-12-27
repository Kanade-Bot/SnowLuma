import type { GroupAdminApi } from '../../bridge/apis/group-admin';
import { MockNotFoundError, MockValidationError } from '../errors';
import { nowSeconds } from '../world/guards';
import { groupRequestEventType, uidForUin } from '../world/identity-sync';
import { MUTE_PERMANENT } from '../world/types';
import {
    assertOutranks,
    mention,
    requireBotAdmin,
    requireBotMember,
    requireBotOwner,
    systemLine,
} from './api-support';
import type { MockApiHost } from './mock-api-hub';

/** QQ caps one mute at 30 days; anything at or above this is stored as permanent. */
const MAX_MUTE_SECONDS = 30 * 86400;

function muteUntil(duration: number, now: number): number {
    if (!Number.isSafeInteger(duration) || duration < 0) {
        throw new MockValidationError(`禁言时长必须是非负整数秒：${duration}`);
    }

    if (duration === 0) {
        return 0;
    }

    return duration >= MAX_MUTE_SECONDS ? MUTE_PERMANENT : now + duration;
}

function describeMute(duration: number): string {
    if (duration === 0) {
        return '0 秒';
    }

    if (duration >= MAX_MUTE_SECONDS) {
        return '（永久）';
    }

    const minutes = Math.floor(duration / 60);
    const seconds = duration % 60;
    return minutes > 0 ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`;
}

function kickOne(host: MockApiHost, groupId: number, userId: number, reason: string): void {
    assertOutranks(host.world, groupId, userId, '移出');
    host.world.removeMember(groupId, userId);
    systemLine(
        host,
        { kind: 'group', groupId },
        `${mention(host.world, host.world.botUin, groupId)} 将 ${mention(host.world, userId)} 移出了群聊${reason ? `（${reason}）` : ''}`,
    );
}

export function mockGroupAdminApi(host: MockApiHost) {
    const { world } = host;
    const botUin = world.botUin;
    const bot = mention(world, botUin);

    return {
        async kickMember(
            groupId: number,
            userId: number,
            _reject: boolean,
            reason = '',
        ): Promise<void> {
            requireBotAdmin(world, groupId, '移出成员');
            kickOne(host, groupId, userId, reason);
            await host.events.emit({
                kind: 'group_member_leave',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                userUin: userId,
                userUid: uidForUin(userId),
                operatorUin: botUin,
                operatorUid: uidForUin(botUin),
                leaveType: 'kick',
            });
        },

        async kickMembers(groupId: number, userIds: number[], _reject: boolean): Promise<void> {
            requireBotAdmin(world, groupId, '批量移出成员');

            // Validate every target before touching the roster so a bad one
            // cannot leave the kick half applied.
            for (const userId of userIds) {
                assertOutranks(world, groupId, userId, '移出');
            }

            for (const userId of userIds) {
                host.world.removeMember(groupId, userId);
                systemLine(
                    host,
                    { kind: 'group', groupId },
                    `${bot} 将 ${mention(world, userId)} 移出了群聊`,
                );
                await host.events.emit({
                    kind: 'group_member_leave',
                    time: nowSeconds(),
                    selfUin: botUin,
                    groupId,
                    userUin: userId,
                    userUid: uidForUin(userId),
                    operatorUin: botUin,
                    operatorUid: uidForUin(botUin),
                    leaveType: 'kick',
                });
            }
        },

        async leave(groupId: number): Promise<void> {
            requireBotMember(world, groupId);
            systemLine(host, { kind: 'group', groupId }, `${bot} 退出了群聊`);
            // Removing the last member dissolves the group; the line above already exists.
            world.removeMember(groupId, botUin);
            await host.events.emit({
                kind: 'group_member_leave',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                userUin: botUin,
                userUid: uidForUin(botUin),
                operatorUin: botUin,
                operatorUid: uidForUin(botUin),
                leaveType: 'leave',
            });
        },

        async muteMember(groupId: number, userId: number, duration: number): Promise<void> {
            requireBotAdmin(world, groupId, '禁言成员');
            assertOutranks(world, groupId, userId, '禁言');
            const until = muteUntil(duration, nowSeconds());
            world.updateMember(groupId, userId, { shutUpUntil: until });
            systemLine(
                host,
                { kind: 'group', groupId },
                duration === 0
                    ? `${bot} 解除了 ${mention(world, userId, groupId)} 的禁言`
                    : `${bot} 禁言了 ${mention(world, userId, groupId)} ${describeMute(duration)}`,
            );
            await host.events.emit({
                kind: 'group_mute',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                userUin: userId,
                operatorUin: botUin,
                duration,
            });
        },

        async muteAll(groupId: number, enable: boolean): Promise<void> {
            requireBotAdmin(world, groupId, '全员禁言');
            world.setGroupMuteAll(groupId, enable ? MUTE_PERMANENT : 0);
            systemLine(
                host,
                { kind: 'group', groupId },
                enable ? `${bot} 开启了全员禁言` : `${bot} 关闭了全员禁言`,
            );
            await host.events.emit({
                kind: 'group_mute',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                userUin: 0,
                operatorUin: botUin,
                duration: enable ? MUTE_PERMANENT : 0,
            });
        },

        async setAdmin(groupId: number, userId: number, enable: boolean): Promise<void> {
            requireBotOwner(world, groupId, '设置管理员');

            if (!world.member(groupId, userId)) {
                throw new MockNotFoundError(`用户 ${userId} 不是群 ${groupId} 的成员`);
            }

            world.updateMember(groupId, userId, { role: enable ? 'admin' : 'member' });
            systemLine(
                host,
                { kind: 'group', groupId },
                enable
                    ? `${bot} 设置 ${mention(world, userId, groupId)} 为管理员`
                    : `${bot} 取消了 ${mention(world, userId, groupId)} 的管理员`,
            );
            await host.events.emit({
                kind: 'group_admin',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                userUin: userId,
                set: enable,
            });
        },

        async setCard(groupId: number, userId: number, card: string): Promise<void> {
            requireBotMember(world, groupId);

            if (userId !== botUin) {
                requireBotAdmin(world, groupId, '修改他人群名片');
            }

            const current = world.member(groupId, userId);

            if (!current) {
                throw new MockNotFoundError(`用户 ${userId} 不是群 ${groupId} 的成员`);
            }

            const previous = current.card;
            world.updateMember(groupId, userId, { card });
            systemLine(
                host,
                { kind: 'group', groupId },
                `${bot} 将 ${mention(world, userId)} 的群名片改为「${card}」`,
            );

            if (previous === card) {
                return;
            }

            await host.events.emit({
                kind: 'group_card_change',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                userUin: userId,
                cardOld: previous,
                cardNew: card,
            });
        },

        async setName(groupId: number, name: string): Promise<void> {
            requireBotAdmin(world, groupId, '修改群名');
            const previous = world.requireGroup(groupId).name;
            world.updateGroup(groupId, { name });
            systemLine(
                host,
                { kind: 'group', groupId },
                `${bot} 将群名从「${previous}」改为「${name}」`,
            );
            await host.events.emit({
                kind: 'group_name_change',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                operatorUin: botUin,
                name,
            });
        },

        async setSpecialTitle(groupId: number, userId: number, title: string): Promise<void> {
            requireBotOwner(world, groupId, '设置群头衔');

            if (!world.member(groupId, userId)) {
                throw new MockNotFoundError(`用户 ${userId} 不是群 ${groupId} 的成员`);
            }

            world.updateMember(groupId, userId, { title });
            systemLine(
                host,
                { kind: 'group', groupId },
                title
                    ? `${bot} 给 ${mention(world, userId, groupId)} 设置了头衔「${title}」`
                    : `${bot} 取消了 ${mention(world, userId, groupId)} 的头衔`,
            );
            await host.events.emit({
                kind: 'group_title_change',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                userUin: userId,
                title,
            });
        },

        /** The bot's own label for the group; local state, no permission involved. */
        async setRemark(groupId: number, remark: string): Promise<void> {
            world.requireGroup(groupId);
            world.updateGroup(groupId, { remark });
        },

        async setAddRequest(
            groupId: number,
            sequence: number,
            eventType: number,
            approve: boolean,
            reason = '',
        ): Promise<void> {
            const request = world
                .pendingGroupRequests()
                .find(
                    (entry) =>
                        entry.groupId === groupId &&
                        entry.sequence === sequence &&
                        groupRequestEventType(entry) === eventType,
                );

            if (!request) {
                throw new MockNotFoundError(
                    `群 ${groupId} 中不存在序列为 ${sequence}、类型为 ${eventType} 的入群请求`,
                );
            }

            const other = mention(world, request.fromUin);

            if (request.type === 'group_add') {
                requireBotAdmin(world, groupId, '处理入群申请');
                world.setRequestStatus(
                    request.flag,
                    approve ? 'approved' : 'rejected',
                    'bot',
                    reason,
                );

                if (!approve) {
                    systemLine(
                        host,
                        { kind: 'group', groupId },
                        `${bot} 拒绝了 ${other} 的入群申请${reason ? `（${reason}）` : ''}`,
                    );
                    return;
                }

                world.addMember(groupId, request.fromUin);
                systemLine(host, { kind: 'group', groupId }, `${bot} 同意了 ${other} 加入群聊`);
                await host.events.emit({
                    kind: 'group_member_join',
                    time: nowSeconds(),
                    selfUin: botUin,
                    groupId,
                    userUin: request.fromUin,
                    userUid: uidForUin(request.fromUin),
                    operatorUin: botUin,
                    operatorUid: uidForUin(botUin),
                    joinType: 'approve',
                });
                return;
            }

            world.setRequestStatus(request.flag, approve ? 'approved' : 'rejected', 'bot', reason);

            if (!approve) {
                systemLine(host, { kind: 'group', groupId }, `${bot} 拒绝了 ${other} 的入群邀请`);
                return;
            }

            world.addMember(groupId, botUin);
            systemLine(host, { kind: 'group', groupId }, `${bot} 接受了 ${other} 的邀请加入了群聊`);
            await host.events.emit({
                kind: 'group_member_join',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                userUin: botUin,
                userUid: uidForUin(botUin),
                operatorUin: request.fromUin,
                operatorUid: uidForUin(request.fromUin),
                invitorUin: request.fromUin,
                invitorUid: uidForUin(request.fromUin),
                joinType: 'invite',
            });
        },
    } satisfies Partial<GroupAdminApi>;
}
