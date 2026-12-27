import type { InteractionApi } from '../../bridge/apis/interaction';
import { MockNotFoundError, MockValidationError } from '../errors';
import { nowSeconds } from '../world/guards';
import { uidForUin } from '../world/identity-sync';
import { mention, requireBotMember, requireBotAdmin, systemLine } from './api-support';
import type { MockApiHost } from './mock-api-hub';

/** QQ allows at most 20 profile likes per call. */
const MAX_LIKES = 20;
const POKE_ACTION = '戳一戳';

export function mockInteractionApi(host: MockApiHost) {
    const { world } = host;
    const botUin = world.botUin;

    return {
        async sendPoke(isGroup: boolean, peerUin: number, targetUin?: number): Promise<void> {
            const bot = mention(world, botUin);

            if (isGroup) {
                requireBotMember(world, peerUin);
                const target = targetUin ?? botUin;

                if (!world.member(peerUin, target)) {
                    throw new MockNotFoundError(`用户 ${target} 不是群 ${peerUin} 的成员`);
                }

                systemLine(
                    host,
                    { kind: 'group', groupId: peerUin },
                    `${bot} ${POKE_ACTION}了 ${mention(world, target, peerUin)}`,
                );
                await host.events.emit({
                    kind: 'group_poke',
                    time: nowSeconds(),
                    selfUin: botUin,
                    groupId: peerUin,
                    userUin: botUin,
                    targetUin: target,
                    action: POKE_ACTION,
                    suffix: '',
                    actionImgUrl: '',
                });
                return;
            }

            world.requireUser(peerUin);
            systemLine(
                host,
                { kind: 'private', peerUin },
                `${bot} ${POKE_ACTION}了 ${mention(world, peerUin)}`,
            );
            await host.events.emit({
                kind: 'friend_poke',
                time: nowSeconds(),
                selfUin: botUin,
                peerUin,
                senderUin: botUin,
                targetUin: peerUin,
                action: POKE_ACTION,
                suffix: '',
                actionImgUrl: '',
            });
        },

        async sendLike(userId: number, count: number): Promise<void> {
            world.requireUser(userId);

            if (!Number.isSafeInteger(count) || count < 1 || count > MAX_LIKES) {
                throw new MockValidationError(`点赞次数必须是 1～${MAX_LIKES} 的整数：${count}`);
            }

            systemLine(
                host,
                { kind: 'private', peerUin: userId },
                `${mention(world, botUin)} 给 ${mention(world, userId)} 的名片点了 ${count} 个赞`,
            );
        },

        async setReaction(
            groupId: number,
            sequence: number,
            code: string,
            isSet: boolean,
        ): Promise<void> {
            requireBotMember(world, groupId);
            const emojiId = code.trim();

            if (!emojiId) {
                throw new MockValidationError('回应表情 id 不能为空');
            }

            if (!world.setReaction(groupId, sequence, emojiId, botUin, isSet)) {
                throw new MockNotFoundError(`群 ${groupId} 中不存在序列为 ${sequence} 的消息`);
            }

            // QQ echoes the bot's own reaction so every device stays in step.
            await host.events.emit({
                kind: 'group_msg_emoji_like',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                operatorUin: botUin,
                operatorUid: uidForUin(botUin),
                msgSeq: sequence,
                emojiId,
                count: isSet ? 1 : 0,
                isAdd: isSet,
            });
        },

        async setEssence(
            groupId: number,
            sequence: number,
            _random: number,
            enable: boolean,
        ): Promise<void> {
            requireBotAdmin(world, groupId, '设置精华消息');
            const message = world.findGroupMessage(groupId, sequence);

            if (!message) {
                throw new MockNotFoundError(`群 ${groupId} 中不存在序列为 ${sequence} 的消息`);
            }

            world.setEssence(groupId, sequence, enable, botUin);
            systemLine(
                host,
                { kind: 'group', groupId },
                enable
                    ? `${mention(world, botUin, groupId)} 将 ${mention(world, message.authorUin, groupId)} 的消息设为精华`
                    : `${mention(world, botUin, groupId)} 取消了一条精华消息`,
            );
            await host.events.emit({
                kind: 'group_essence',
                time: nowSeconds(),
                selfUin: botUin,
                groupId,
                senderUin: message.authorUin,
                operatorUin: botUin,
                msgSeq: sequence,
                random: message.msgId,
                set: enable,
            });
        },

        async getEmojiLikes(groupId: number, sequence: number, emojiId: string) {
            const reaction = world
                .findGroupMessage(groupId, sequence)
                ?.reactions.find((entry) => entry.emojiId === emojiId);

            return {
                users: (reaction?.uins ?? []).map((uin) => ({ uin })),
                cookie: '',
                isLast: true,
            };
        },

        async fetchReactionSummary(groupId: number, sequence: number) {
            const message = world.findGroupMessage(groupId, sequence);

            return (message?.reactions ?? []).map((entry) => ({
                emojiId: entry.emojiId,
                emojiType: 1,
                count: entry.uins.length,
                lastReactionTime: message?.time ?? 0,
            }));
        },
    } satisfies Partial<InteractionApi>;
}
