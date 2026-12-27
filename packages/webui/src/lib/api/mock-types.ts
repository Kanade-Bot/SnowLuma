import type { MessageElement } from './mock-element';

/**
 * Wire shapes of `/api/mock/*` (see `packages/core/src/mock/dto.ts`).
 * Kept independent of the server: the WebUI only ever sees JSON.
 */

export type MockRole = 'owner' | 'admin' | 'member';
export type MockScope = 'group' | 'private' | 'temp';
export type MockConversationKind = 'group' | 'private' | 'temp';
export type MockRequestType = 'friend' | 'group_add' | 'group_invite';
export type MockRequestStatus = 'pending' | 'approved' | 'rejected';

export interface MockUser {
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

export interface MockMember {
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

export interface MockGroup {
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
    members: MockMember[];
}

export interface MockRequest {
    flag: string;
    /** What a bot receives in the request event. */
    onebotFlag: string;
    sequence: number;
    type: MockRequestType;
    fromUin: number;
    fromNickname: string;
    groupId?: number;
    groupName?: string;
    comment: string;
    status: MockRequestStatus;
    time: number;
    resolvedBy?: 'bot' | 'tester';
    reason?: string;
}

export interface MockReaction {
    emojiId: string;
    uins: number[];
}

export interface MockMediaOrigin {
    index: number;
    source: string;
    mediaId: string;
}

export interface MockMessage {
    kind: 'message';
    id: string;
    n: number;
    scope: MockScope;
    conversationKey: string;
    groupId?: number;
    peerUin?: number;
    authorUin: number;
    author: { nickname: string; card: string; role?: MockRole } | null;
    isBot: boolean;
    time: number;
    msgSeq: number;
    ntMsgSeq?: number;
    clientSeq?: number;
    msgId: number;
    onebotMessageId: number;
    /** Media references use the `mock://media/<id>` scheme. */
    elements: MessageElement[];
    recalled: boolean;
    recalledBy?: number;
    reactions: MockReaction[];
    essence: boolean;
    essenceBy?: number;
    mediaOrigins?: MockMediaOrigin[];
    missingMedia?: number[];
    truncated?: true;
}

export interface MockSystemLine {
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

export type MockEntry = MockMessage | MockSystemLine;

export interface MockConversation {
    key: string;
    kind: MockConversationKind;
    groupId?: number;
    peerUin?: number;
    title: string;
    avatarUin: number;
    lastN: number;
    lastTime: number;
    lastPreview: string;
    messageCount: number;
    unread: number;
}

export interface MockStatus {
    mode: 'mock';
    bot: { uin: number; nickname: string };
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

export interface MockBotStatus {
    status: number;
    extStatus: number;
    batteryStatus: number;
    setTime: number;
}

export interface MockWorld {
    version: number;
    botUin: number;
    botStatus?: MockBotStatus;
    online: boolean;
    users: MockUser[];
    groups: MockGroup[];
    requests: MockRequest[];
}

export interface MockMedia {
    id: string;
    fileName: string;
    mime: string;
    size: number;
    /** Relative WebUI path for `<img>` etc. */
    url: string;
    /** Value to put into a segment's `file` / `url` field. */
    source: string;
}

export type MockFaultEffect =
    | { type: 'error'; message: string }
    | { type: 'delay'; ms: number }
    | {
          type: 'probability';
          probability: number;
          effect: { type: 'error'; message: string };
      };

export interface MockFaultScope {
    kind: MockConversationKind;
    groupId?: number;
    peerUin?: number;
}

export interface MockFaultRule {
    id: string;
    name: string;
    enabled: boolean;
    method: string;
    scope?: MockFaultScope;
    effect: MockFaultEffect;
    remaining?: number;
    hits: number;
    /** When the rule last fired, Unix seconds. */
    lastFiredAt?: number;
}

export type MockStreamFrame =
    | { kind: 'hello'; version: number; botUin: number; online: boolean }
    | { kind: 'dropped'; count: number }
    | { kind: 'message'; version: number; conversationKey: string; entry: MockEntry }
    | {
          kind: 'message_updated';
          version: number;
          conversationKey: string;
          entry: MockEntry;
      }
    | {
          kind: 'world';
          version: number;
          subject: 'contacts' | 'media' | 'conversation' | 'reset';
          conversationKey?: string;
          online: boolean;
      }
    | { kind: 'request'; version: number; requests: MockRequest[] }
    | {
          kind: 'fault';
          version: number;
          event: 'fired' | 'changed';
          rules: MockFaultRule[];
          ruleId?: string;
      };

/** OneBot segment as `MessageBuilder.toOneBot()` emits it. */
export interface MockSegment {
    type: string;
    data?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface MockSendMessageInput {
    authorUin: number;
    /** Plain text, a CQ-code string, or a segment array. */
    content: string | MockSegment[];
    /** Treat a string as literal text even when it contains CQ codes. */
    autoEscape?: boolean;
    /** Mock message id to quote. */
    replyTo?: string;
    /** Overrides the role reported in the group event. */
    senderRole?: MockRole;
}

export interface MockUploadOptions {
    onProgress?: (ratio: number) => void;
    signal?: AbortSignal;
}

export const MOCK_CONVERSATION_PATH = '/mock-media';
export const MOCK_AVATAR_PATH = '/mock-avatar';

/** WebUI path for a stored media reference (`mock://media/<id>` or an absolute mock URL). */
export function mockMediaSrc(reference: string | undefined): string | undefined {
    if (!reference) {
        return undefined;
    }

    const trimmed = reference.trim();
    const index = trimmed.indexOf(`${MOCK_CONVERSATION_PATH}/`);

    if (trimmed.startsWith('mock://media/')) {
        return `${MOCK_CONVERSATION_PATH}/${trimmed.slice('mock://media/'.length)}`;
    }

    if (index >= 0) {
        return trimmed.slice(index);
    }

    return trimmed;
}

/** Identicon path for a mock account. */
export function mockAvatarUrl(uin: number): string {
    return `${MOCK_AVATAR_PATH}/${uin}`;
}

export function mockDisplayName(
    user: Pick<MockUser, 'uin' | 'nickname' | 'remark'> | undefined,
    fallback = '',
): string {
    return user?.remark || user?.nickname || fallback || String(user?.uin ?? '');
}

export function formatMockTime(unixSeconds: number): string {
    const date = new Date(unixSeconds * 1000);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatMockDateTime(unixSeconds: number): string {
    const date = new Date(unixSeconds * 1000);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${formatMockTime(unixSeconds)}`;
}
