import type { IdentityService } from '@snowluma/protocol/identity-service';
import type {
    FriendInfo,
    GroupMemberInfo,
    GroupRequestInfo,
    QQGroupInfo,
    UserProfileInfo,
} from '@snowluma/protocol/qq-info';
import type { MockGroup, MockMember, MockRequest, MockUser } from './types';
import { MUTE_PERMANENT } from './types';
import type { MockWorld } from './world';

const UID_PATTERN = /^mock_u_(\d{5,10})$/;

/** uid ↔ uin is a pure function in both directions, so identity never drifts. */
export function uidForUin(uin: number): string {
    return `mock_u_${uin}`;
}

export function uinFromUid(uid: string): number | null {
    const match = UID_PATTERN.exec(uid.trim());

    return match ? Number(match[1]) : null;
}

export function toUserProfile(user: MockUser): UserProfileInfo {
    return {
        uin: user.uin,
        uid: uidForUin(user.uin),
        nickname: user.nickname,
        remark: user.remark,
        qid: `mock_${user.uin}`,
        sex: user.sex,
        age: user.age,
        sign: user.sign,
        avatar: `https://q1.qlogo.cn/g?b=qq&nk=${user.uin}&s=640`,
        level: user.level,
        qidianMasterFlag: 0,
        qidianCrewFlag: 0,
        qidianCrewFlag2: 0,
    };
}

export function toFriendInfo(user: MockUser): FriendInfo {
    return {
        uin: user.uin,
        uid: uidForUin(user.uin),
        nickname: user.nickname,
        remark: user.remark,
    };
}

export function toGroupInfo(group: MockGroup): QQGroupInfo {
    return {
        groupId: group.groupId,
        groupName: group.name,
        remark: group.remark,
        memberCount: group.members.length,
        memberMax: group.memberMax,
        members: new Map(),
        createTime: group.createTime,
        memo: group.announcement,
        description: group.description,
        allMuted: group.allMutedUntil === MUTE_PERMANENT || group.allMutedUntil > Date.now() / 1000,
    };
}

/** `user` is absent for a member whose account the tester deleted meanwhile. */
export function toMemberInfo(member: MockMember, user: MockUser | undefined): GroupMemberInfo {
    return {
        uin: member.uin,
        uid: uidForUin(member.uin),
        nickname: user?.nickname ?? '',
        card: member.card,
        isRobot: false,
        role: member.role,
        level: user?.level ?? 0,
        title: member.title,
        joinTime: member.joinTime,
        lastSentTime: 0,
        shutUpTime: member.shutUpUntil,
    };
}

/** Wire event types the OneBot flag parser recognises: 1 = join request, 2 = invitation to self. */
export function groupRequestEventType(request: MockRequest): number {
    return request.type === 'group_add' ? 1 : 2;
}

/** Canonical SnowLuma flag; `handleGroupAddRequest` resolves it through the request inboxes. */
export function onebotRequestFlag(request: MockRequest): string {
    if (request.type === 'friend') {
        return request.flag;
    }

    return [
        'slreq',
        '1',
        request.sequence,
        request.groupId,
        groupRequestEventType(request),
        0,
    ].join(':');
}

export function toGroupRequestInfo(request: MockRequest, world: MockWorld): GroupRequestInfo {
    if (request.type === 'friend') {
        throw new Error('friend requests are not group requests');
    }

    const group = world.group(request.groupId!);
    const from = world.user(request.fromUin);
    const selfInvitation = request.type === 'group_invite';
    const targetUin = selfInvitation ? world.botUin : request.fromUin;
    const target = world.user(targetUin);

    return {
        groupId: request.groupId!,
        groupName: group?.name ?? '',
        targetUid: uidForUin(targetUin),
        targetUin,
        targetName: target?.nickname ?? '',
        invitorUid: selfInvitation ? uidForUin(request.fromUin) : '',
        invitorUin: selfInvitation ? request.fromUin : 0,
        invitorName: selfInvitation ? (from?.nickname ?? '') : '',
        operatorUid: '',
        operatorUin: 0,
        operatorName: '',
        sequence: request.sequence,
        // QQ reports 1 for an untreated request; the mock only lists pending ones.
        state: 1,
        eventType: groupRequestEventType(request),
        comment: request.comment,
        filtered: false,
    };
}

/**
 * Pushes the whole world into the identity service. One direction only:
 * the world is the source of truth and the identity cache is a projection,
 * so a full resync after every contact change cannot leave stale entries.
 */
export function syncIdentity(world: MockWorld, identity: IdentityService): void {
    for (const user of world.users) {
        identity.rememberUserProfile(toUserProfile(user));
    }

    identity.rememberFriends(world.friends().map(toFriendInfo));
    identity.rememberGroups(world.groups.map(toGroupInfo));

    for (const group of world.groups) {
        identity.rememberGroupMembers(
            group.groupId,
            group.members.map((member) => toMemberInfo(member, world.user(member.uin))),
        );
    }

    identity.rememberGroupRequests(
        world.pendingGroupRequests().map((request) => toGroupRequestInfo(request, world)),
    );
    identity.nickname = world.bot().nickname;
}
