import type { FriendCategoryInfo, FriendInfo, GroupRequestInfo } from '@snowluma/protocol/qq-info';
import type { ContactsApi } from '../../bridge/apis/contacts';
import type { DownloadRKeyInfo } from '../../bridge/bridge';
import { MockNotFoundError } from '../errors';
import { nowSeconds } from '../world/guards';
import {
    toFriendInfo,
    toGroupInfo,
    toGroupRequestInfo,
    toMemberInfo,
    toUserProfile,
    uinFromUid,
} from '../world/identity-sync';
import type { MockApiHost } from './mock-api-hub';

/** Rkey types OneBot signs image, video and voice URLs with; the values are decorative. */
const MOCK_RKEY_TYPES = [10, 20, 12, 22, 14, 24, 2] as const;

/**
 * Reads the world. Every method also keeps the identity projection in step
 * the way the real roster fetches do, although the runtime already resyncs
 * on each contact change.
 */
export function mockContactsApi(host: MockApiHost) {
    const { world } = host;

    return {
        async fetchFriendList(): Promise<FriendInfo[]> {
            return world.friends().map(toFriendInfo);
        },

        async fetchFriendCategories(): Promise<FriendCategoryInfo[]> {
            const friends = world.friends().map(toFriendInfo);

            return [
                {
                    categoryId: 1,
                    categoryName: '我的好友',
                    memberCount: friends.length,
                    sortId: 1,
                    friends,
                },
            ];
        },

        async fetchGroupList() {
            return world.groups.map(toGroupInfo);
        },

        async fetchGroupDetail(groupId: number) {
            const group = world.group(groupId);
            return group ? toGroupInfo(group) : null;
        },

        async fetchGroupMemberList(groupId: number) {
            return world
                .requireGroup(groupId)
                .members.map((member) => toMemberInfo(member, world.user(member.uin)));
        },

        async fetchUserProfile(uin: number) {
            return toUserProfile(world.requireUser(uin));
        },

        async fetchUserProfileByUid(uid: string) {
            const uin = uinFromUid(uid);

            if (uin === null) {
                throw new MockNotFoundError(`mock 无法识别 uid ${uid}`);
            }

            return toUserProfile(world.requireUser(uin));
        },

        async fetchQidianCorpInfo(_uin: number) {
            return null;
        },

        async fetchGroupRequests(filtered = false): Promise<GroupRequestInfo[]> {
            return filtered
                ? []
                : world.pendingGroupRequests().map((request) => toGroupRequestInfo(request, world));
        },

        async fetchGroupRequestsByUid(filtered = false): Promise<GroupRequestInfo[]> {
            return filtered
                ? []
                : world.pendingGroupRequests().map((request) => toGroupRequestInfo(request, world));
        },

        async resolveGroupJoinRequest(
            groupId: number,
            uid: string,
            subType: 'add' | 'invite',
            invitedUid?: string,
        ): Promise<GroupRequestInfo | null> {
            const wanted = subType === 'add' ? 'group_add' : 'group_invite';
            const request = world.pendingGroupRequests().find((entry) => {
                if (entry.groupId !== groupId || entry.type !== wanted) {
                    return false;
                }

                const info = toGroupRequestInfo(entry, world);
                return subType === 'add'
                    ? info.targetUid === uid
                    : info.invitorUid === uid && info.targetUid === invitedUid;
            });

            return request ? toGroupRequestInfo(request, world) : null;
        },

        /** Private invite cards do not exist in the mock: no card sequences to remember. */
        rememberGroupInviteCardSequence(): boolean {
            return false;
        },

        getGroupInviteCardSequence(): number | undefined {
            return undefined;
        },

        findGroupInviteCardGroupBySequence(): number | undefined {
            return undefined;
        },

        async fetchDownloadRKeys(): Promise<DownloadRKeyInfo[]> {
            const now = nowSeconds();

            return MOCK_RKEY_TYPES.map((type) => ({
                rkey: `mock-rkey-${type}`,
                ttlSeconds: 86400,
                storeId: 1,
                createTime: now,
                type,
            }));
        },
    } satisfies Partial<ContactsApi>;
}
