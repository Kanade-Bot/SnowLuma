import type { MessageElement } from '@snowluma/protocol/events';
import type { MockFaultRule } from './faults';
import type {
    MockConversationKind,
    MockMediaOrigin,
    MockReaction,
    MockRole,
    MockScope,
} from './world/types';

/** Wire shapes of `/api/mock/*`. Every endpoint returns an object. */

export interface MockUserDto {
    uin: number;
    nickname: string;
    remark: string;
    sex: 'male' | 'female' | 'unknown';
    age: number;
    sign: string;
    level: number;
    isFriend: boolean;
    isBot: boolean;
}

export interface MockMemberDto {
    uin: number;
    nickname: string;
    role: MockRole;
    card: string;
    title: string;
    joinTime: number;
    /** Unix seconds; 0 when not muted. */
    shutUpUntil: number;
    muted: boolean;
    isBot: boolean;
}

export interface MockGroupDto {
    groupId: number;
    name: string;
    ownerUin: number;
    announcement: string;
    description: string;
    remark: string;
    allMutedUntil: number;
    allMuted: boolean;
    createTime: number;
    memberMax: number;
    members: MockMemberDto[];
}

export interface MockRequestDto {
    flag: string;
    /** What a bot receives in the event: the mock flag, or canonical `slreq:…` for groups. */
    onebotFlag: string;
    sequence: number;
    type: 'friend' | 'group_add' | 'group_invite';
    fromUin: number;
    fromNickname: string;
    groupId?: number;
    groupName?: string;
    comment: string;
    status: 'pending' | 'approved' | 'rejected';
    time: number;
    resolvedBy?: 'bot' | 'tester';
    reason?: string;
}

export interface MockMessageDto {
    kind: 'message';
    id: string;
    n: number;
    scope: MockScope;
    conversationKey: string;
    groupId?: number;
    peerUin?: number;
    authorUin: number;
    /** Snapshot of the author at serialization time; null once the user is deleted. */
    author: { nickname: string; card: string; role?: MockRole } | null;
    isBot: boolean;
    time: number;
    msgSeq: number;
    ntMsgSeq?: number;
    clientSeq?: number;
    msgId: number;
    /** The signed int32 `message_id` the bot sees. */
    onebotMessageId: number;
    /** Media references use the `mock://media/<id>` scheme. */
    elements: MessageElement[];
    recalled: boolean;
    recalledBy?: number;
    reactions: MockReaction[];
    essence: boolean;
    essenceBy?: number;
    mediaOrigins?: MockMediaOrigin[];
    /** Element positions whose media file is missing on disk. */
    missingMedia?: number[];
    /** True when a stream frame replaced oversized elements with a stub. */
    truncated?: true;
}

export interface MockSystemLineDto {
    kind: 'system';
    id: string;
    n: number;
    scope: MockScope;
    conversationKey: string;
    groupId?: number;
    peerUin?: number;
    time: number;
    text: string;
}

export type MockEntryDto = MockMessageDto | MockSystemLineDto;

export interface MockConversationDto {
    key: string;
    kind: MockConversationKind;
    groupId?: number;
    peerUin?: number;
    title: string;
    /** Uin whose identicon represents the conversation. */
    avatarUin: number;
    lastN: number;
    lastTime: number;
    lastPreview: string;
    messageCount: number;
    unread: number;
}

export interface MockStatusDto {
    mode: 'mock';
    bot: { uin: number; nickname: string };
    /** Whether a OneBot session is currently bound to the mock bridge. */
    online: boolean;
    mediaBase: string;
    worldVersion: number;
    counts: {
        users: number;
        friends: number;
        groups: number;
        messages: number;
        pendingRequests: number;
    };
    activeFaults: number;
}

export interface MockWorldDto {
    version: number;
    botUin: number;
    botStatus?: { status: number; extStatus: number; batteryStatus: number; setTime: number };
    online: boolean;
    users: MockUserDto[];
    groups: MockGroupDto[];
    requests: MockRequestDto[];
}

export interface MockMediaDto {
    id: string;
    fileName: string;
    mime: string;
    size: number;
    /** Relative WebUI path for `<img>` etc. */
    url: string;
    /** Value to put into a segment's `file`/`url` field when sending to the bot. */
    source: string;
}

export type MockStreamFrame =
    | { kind: 'hello'; version: number; botUin: number; online: boolean }
    | { kind: 'dropped'; count: number }
    | { kind: 'message'; version: number; conversationKey: string; entry: MockEntryDto }
    | { kind: 'message_updated'; version: number; conversationKey: string; entry: MockEntryDto }
    | {
          kind: 'world';
          version: number;
          subject: 'contacts' | 'media' | 'conversation' | 'reset';
          conversationKey?: string;
          online: boolean;
      }
    | { kind: 'request'; version: number; requests: MockRequestDto[] }
    | {
          kind: 'fault';
          version: number;
          event: 'fired' | 'changed';
          rules: MockFaultRule[];
          ruleId?: string;
      };
