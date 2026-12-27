import type { MessageElement } from '@snowluma/protocol/events';

/** Bumped whenever the on-disk layout of `MockWorldData` changes incompatibly. */
export const MOCK_WORLD_FORMAT = 1;

export type MockSex = 'male' | 'female' | 'unknown';
export type MockRole = 'owner' | 'admin' | 'member';
/** `temp` is a group temp session (临时会话) between the bot and one member. */
export type MockScope = 'group' | 'private' | 'temp';
export type MockRequestType = 'friend' | 'group_add' | 'group_invite';
export type MockRequestStatus = 'pending' | 'approved' | 'rejected';

/** QQ's own convention for a group-wide mute: 0 = off, 0xFFFFFFFF = permanent. */
export const MUTE_PERMANENT = 0xffffffff;

export interface MockUser {
    uin: number;
    nickname: string;
    /** Only meaningful for friends. */
    remark: string;
    sex: MockSex;
    age: number;
    sign: string;
    level: number;
    isFriend: boolean;
}

export interface MockMember {
    uin: number;
    role: MockRole;
    /** Empty when unset. */
    card: string;
    title: string;
    /** Unix seconds. */
    joinTime: number;
    /** Mute expiry in Unix seconds; 0 when not muted. */
    shutUpUntil: number;
}

export interface MockGroup {
    groupId: number;
    name: string;
    ownerUin: number;
    announcement: string;
    description: string;
    /** 0 when no group-wide mute is active. */
    allMutedUntil: number;
    /** The bot's local remark for the group. */
    remark: string;
    createTime: number;
    memberMax: number;
    members: MockMember[];
}

export interface MockReaction {
    /** QQ system faces are numeric strings; market faces are alphanumeric. */
    emojiId: string;
    /** Uins that currently hold this reaction, in reaction order. */
    uins: number[];
}

/** The original source that a stored `mock://media/<id>` reference replaced. */
export interface MockMediaOrigin {
    index: number;
    /** Truncated description of the bot-supplied source, never the payload itself. */
    source: string;
    mediaId: string;
}

export interface MockMessage {
    /** `m<n>`; `n` is the insertion order shared with system lines. */
    id: string;
    n: number;
    scope: MockScope;
    /** Set for group and temp messages. */
    groupId?: number;
    /** The other participant of a private or temp conversation. */
    peerUin?: number;
    /** The bot or a virtual user. */
    authorUin: number;
    /** Unix seconds. */
    time: number;
    /** Group: per-group sequence shared by every sender. Private/temp: sender-local. */
    msgSeq: number;
    /** Private/temp: conversation-wide sequence. */
    ntMsgSeq?: number;
    /** Private/temp: sender-local sequence. */
    clientSeq?: number;
    /** Random uint32 in [1, 0xFFFFFFFF], matching QQ's message random. */
    msgId: number;
    elements: MessageElement[];
    recalled: boolean;
    recalledBy?: number;
    reactions: MockReaction[];
    essence: boolean;
    essenceBy?: number;
    mediaOrigins?: MockMediaOrigin[];
}

/** A grey, tester-only line. Never delivered to the bot. */
export interface MockSystemLine {
    /** `s<n>`; `n` is the insertion order shared with messages. */
    id: string;
    n: number;
    scope: MockScope;
    groupId?: number;
    peerUin?: number;
    time: number;
    text: string;
}

export interface MockRequest {
    /** `mock-req-<n>`; the mock's own handle and the `friend_request` flag. */
    flag: string;
    /** Same `n` as the flag. Group request flags to bots embed it (`slreq:1:<n>:…`). */
    sequence: number;
    type: MockRequestType;
    fromUin: number;
    groupId?: number;
    comment: string;
    status: MockRequestStatus;
    time: number;
    /** Who resolved it. Absent while pending. */
    resolvedBy?: 'bot' | 'tester';
    /** Rejection reason, when one was supplied. */
    reason?: string;
}

export interface MockMediaRecord {
    /** 32 hex chars. */
    id: string;
    fileName: string;
    mime: string;
    size: number;
    createdAt: number;
}

/** Online status the bot last set through a profile action. */
export interface MockBotStatus {
    status: number;
    extStatus: number;
    batteryStatus: number;
    setTime: number;
}

export interface MockCounters {
    /** Keyed by group id. */
    groupSeq: Record<string, number>;
    /** Keyed by conversation peer (`<peerUin>` or `<peerUin>:<groupId>`). */
    privateNtSeq: Record<string, number>;
    /** Keyed by author uin. */
    senderMsgSeq: Record<string, number>;
    senderClientSeq: Record<string, number>;
    /** Shared insertion counter for messages and system lines. */
    entry: number;
    request: number;
}

export interface MockWorldData {
    format: number;
    botUin: number;
    users: MockUser[];
    groups: MockGroup[];
    messages: MockMessage[];
    systemLines: MockSystemLine[];
    requests: MockRequest[];
    media: MockMediaRecord[];
    botStatus?: MockBotStatus;
    counters: MockCounters;
}

export type MockConversationKind = 'group' | 'private' | 'temp';

export interface MockConversationRef {
    kind: MockConversationKind;
    groupId?: number;
    peerUin?: number;
}

export type MockConversationEntry =
    ({ kind: 'message' } & MockMessage) | ({ kind: 'system' } & MockSystemLine);
