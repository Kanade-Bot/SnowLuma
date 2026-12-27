import type { FriendApi } from '../../bridge/apis/friend';
import { MockNotFoundError } from '../errors';
import { nowSeconds } from '../world/guards';
import type { MockRequest } from '../world/types';
import { mention, systemLine } from './api-support';
import type { MockApiHost } from './mock-api-hub';

/** `set_friend_add_request` passes the event flag through untouched. */
function findFriendRequest(host: MockApiHost, uidOrFlag: string): MockRequest {
    const trimmed = uidOrFlag.trim();
    const request = host.world.request(trimmed);

    if (request?.type === 'friend') {
        return request;
    }

    // Digits are an account number; `mock_u_<uin>` is the identity uid.
    const uin = /^\d{5,10}$/.test(trimmed)
        ? Number(trimmed)
        : trimmed.startsWith('mock_u_')
          ? Number(trimmed.slice('mock_u_'.length))
          : NaN;
    const byUin = host.world
        .pendingRequests()
        .find((entry) => entry.type === 'friend' && entry.fromUin === uin);

    if (byUin) {
        return byUin;
    }

    throw new MockNotFoundError(`没有与 ${uidOrFlag} 对应的待处理好友申请`);
}

export function mockFriendApi(host: MockApiHost) {
    return {
        async handleRequest(uidOrFlag: string, approve: boolean): Promise<void> {
            const request = findFriendRequest(host, uidOrFlag);
            const applicant = mention(host.world, request.fromUin);

            if (request.status !== 'pending') {
                throw new MockNotFoundError(
                    `好友申请 ${request.flag} 已处理过（${request.status}）`,
                );
            }

            host.world.setRequestStatus(request.flag, approve ? 'approved' : 'rejected', 'bot');
            systemLine(
                host,
                { kind: 'private', peerUin: request.fromUin },
                approve
                    ? `${mention(host.world, host.world.botUin)} 同意了 ${applicant} 的好友申请`
                    : `${mention(host.world, host.world.botUin)} 拒绝了 ${applicant} 的好友申请`,
            );

            if (approve) {
                host.world.setFriend(request.fromUin, true);
                await host.events.emit({
                    kind: 'friend_add',
                    time: nowSeconds(),
                    selfUin: host.world.botUin,
                    userUin: request.fromUin,
                });
            }
        },

        async delete(userId: number, block = false): Promise<void> {
            if (!host.world.user(userId)?.isFriend) {
                throw new MockNotFoundError(`${mention(host.world, userId)} 不是 bot 的好友`);
            }

            host.world.setFriend(userId, false);
            systemLine(
                host,
                { kind: 'private', peerUin: userId },
                `${mention(host.world, host.world.botUin)} 删除了好友 ${mention(host.world, userId)}${block ? '（并拉黑）' : ''}`,
            );
        },

        async setRemark(userId: number, remark: string): Promise<void> {
            if (!host.world.user(userId)?.isFriend) {
                throw new MockNotFoundError(
                    `${mention(host.world, userId)} 不是 bot 的好友，无法设置备注`,
                );
            }

            host.world.updateUser(userId, { remark });
        },

        /** "可能认识的人" has no mock counterpart; an empty list is the honest answer. */
        async getDoubtRequests() {
            return [];
        },
    } satisfies Partial<FriendApi>;
}
