import { randomInt } from 'node:crypto';
import type { MessageElement } from '@snowluma/protocol/events';
import { MockNotFoundError, MockValidationError } from '../errors';
import { conversationKey, parseConversationKey, privateKey, tempKey } from './conversation';
import {
    isMockUin,
    MAX_TEXT_LENGTH,
    nowSeconds,
    optionalCount,
    optionalText,
    requireText,
} from './guards';
import {
    createSeedData,
    generateUsers,
    type GenerateUsersOptions,
    type MockSeedOptions,
} from './seed';
import type {
    MockConversationEntry,
    MockConversationRef,
    MockGroup,
    MockMediaRecord,
    MockMember,
    MockMessage,
    MockRequest,
    MockRequestStatus,
    MockRequestType,
    MockRole,
    MockScope,
    MockSex,
    MockSystemLine,
    MockUser,
    MockWorldData,
} from './types';
import { MUTE_PERMANENT } from './types';
import { parseWorldData } from './validate';

export type MockChangeType =
    | 'contacts'
    | 'message'
    | 'message_updated'
    | 'requests'
    | 'media'
    | 'conversation_cleared'
    | 'reset';

export interface MockChange {
    type: MockChangeType;
    /** Present for conversation-scoped changes. */
    conversationKey?: string;
    /** Present when a single entry changed. */
    entryId?: string;
}

export interface MockChangeEvent extends MockChange {
    version: number;
}

export interface AppendMessageInput {
    scope: MockScope;
    groupId?: number;
    peerUin?: number;
    authorUin: number;
    elements: MessageElement[];
    /** Unix seconds. Defaults to now. */
    time?: number;
    /** Reuse a random the caller already handed out (bot sends). */
    msgId?: number;
}

export interface AppendSystemLineInput {
    scope: MockScope;
    groupId?: number;
    peerUin?: number;
    text: string;
    /** Unix seconds. Defaults to now. */
    time?: number;
}

export interface AddUserInput {
    uin: number;
    nickname: string;
    remark?: string;
    sex?: MockSex;
    age?: number;
    sign?: string;
    level?: number;
    isFriend?: boolean;
}

export interface AddGroupInput {
    groupId: number;
    name: string;
    ownerUin: number;
    announcement?: string;
    description?: string;
    memberMax?: number;
}

export interface AddRequestInput {
    type: MockRequestType;
    fromUin: number;
    groupId?: number;
    comment?: string;
    /** Unix seconds. Defaults to now. */
    time?: number;
}

export interface PrivateMessageMatch {
    clientSeq?: number;
    msgSeq?: number;
    random?: number;
}

export interface ConversationSlice {
    entries: MockConversationEntry[];
    hasMore: boolean;
}

export interface ConversationInfo {
    key: string;
    ref: MockConversationRef;
    /** Insertion order of the newest entry; 0 when the conversation is empty. */
    lastN: number;
    /** Messages only; system lines are not counted. */
    messageCount: number;
}

/** Exclusive upper bound of the uint32 message-random range. */
const RANDOM_RANGE_MAX = 0x1_0000_0000;

function privateCounterKey(scope: MockScope, peerUin: number, groupId?: number): string {
    return scope === 'temp' ? `${peerUin}:${groupId}` : String(peerUin);
}

function roleRank(role: MockRole): number {
    return role === 'owner' ? 2 : role === 'admin' ? 1 : 0;
}

/**
 * The single source of truth for the mock: users, groups, messages, requests
 * and the sequence counters that keep them consistent. Purely in-memory and
 * unaware of the bridge — every mutation publishes a {@link MockChange} and
 * the runtime decides what follows (identity sync, persistence, SSE frames).
 */
export class MockWorld {
    private data_: MockWorldData;
    private version_ = 0;
    private readonly listeners = new Set<(event: MockChangeEvent) => void>();
    private readonly usersByUin = new Map<number, MockUser>();
    private readonly groupsById = new Map<number, MockGroup>();
    private readonly messagesById = new Map<string, MockMessage>();
    private readonly linesById = new Map<string, MockSystemLine>();
    private readonly requestsByFlag = new Map<string, MockRequest>();
    private readonly mediaRecords = new Map<string, MockMediaRecord>();
    private readonly usedMsgIds = new Set<number>();

    private constructor(data: MockWorldData) {
        this.data_ = data;
        this.reindex();
    }

    static seed(options: MockSeedOptions = {}): MockWorld {
        return new MockWorld(createSeedData(options));
    }

    /** Builds a world from persisted or imported JSON; throws `MockValidationError`. */
    static fromData(data: unknown): MockWorld {
        return new MockWorld(parseWorldData(data));
    }

    /** The JSON document behind this world. Callers must treat it as read-only. */
    get data(): MockWorldData {
        return this.data_;
    }

    get version(): number {
        return this.version_;
    }

    get botUin(): number {
        return this.data_.botUin;
    }

    subscribe(listener: (event: MockChangeEvent) => void): () => void {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    }

    /** Swap the whole content (import / reset). Publishes a single `reset`. */
    replace(data: unknown): void {
        this.data_ = parseWorldData(data);
        this.reindex();
        this.publish({ type: 'reset' });
    }

    export(): MockWorldData {
        return structuredClone(this.data_);
    }

    // ── Users ────────────────────────────────────────────────────────────────

    get users(): readonly MockUser[] {
        return this.data_.users;
    }

    user(uin: number): MockUser | undefined {
        return this.usersByUin.get(uin);
    }

    requireUser(uin: number): MockUser {
        const found = this.usersByUin.get(uin);

        if (!found) {
            throw new MockNotFoundError(`mock 世界中不存在用户 ${uin}`);
        }

        return found;
    }

    bot(): MockUser {
        return this.requireUser(this.data_.botUin);
    }

    isBot(uin: number): boolean {
        return uin === this.data_.botUin;
    }

    friends(): MockUser[] {
        return this.data_.users.filter((entry) => entry.isFriend);
    }

    addUser(input: AddUserInput): MockUser {
        if (!isMockUin(input.uin)) {
            throw new MockValidationError(
                `QQ 号必须是 5～10 位数字且不超过 4294967295：${String(input.uin)}`,
            );
        }

        if (this.usersByUin.has(input.uin)) {
            throw new MockValidationError(`用户 ${input.uin} 已存在`);
        }

        const created: MockUser = {
            uin: input.uin,
            nickname: requireText(input.nickname, '昵称'),
            remark: optionalText(input.remark, '备注'),
            sex: input.sex ?? 'unknown',
            age: optionalCount(input.age, '年龄', 200),
            sign: optionalText(input.sign, '签名'),
            level: optionalCount(input.level, '等级', 1024),
            isFriend: input.isFriend === true,
        };

        if (created.isFriend && created.uin === this.data_.botUin) {
            throw new MockValidationError('bot 不能成为自己的好友');
        }

        this.data_.users.push(created);
        this.usersByUin.set(created.uin, created);
        this.publish({ type: 'contacts' });
        return created;
    }

    updateUser(uin: number, patch: Partial<Omit<MockUser, 'uin'>>): MockUser {
        const target = this.requireUser(uin);
        const next: MockUser = {
            ...target,
            ...(patch.nickname !== undefined
                ? { nickname: requireText(patch.nickname, '昵称') }
                : {}),
            ...(patch.remark !== undefined ? { remark: optionalText(patch.remark, '备注') } : {}),
            ...(patch.sex !== undefined ? { sex: patch.sex } : {}),
            ...(patch.age !== undefined ? { age: optionalCount(patch.age, '年龄', 200) } : {}),
            ...(patch.sign !== undefined ? { sign: optionalText(patch.sign, '签名') } : {}),
            ...(patch.level !== undefined
                ? { level: optionalCount(patch.level, '等级', 1024) }
                : {}),
            ...(patch.isFriend !== undefined ? { isFriend: patch.isFriend } : {}),
        };

        if (next.isFriend && uin === this.data_.botUin) {
            throw new MockValidationError('bot 不能成为自己的好友');
        }

        this.replaceUser(target, next);
        return next;
    }

    setFriend(uin: number, isFriend: boolean): MockUser {
        return this.updateUser(uin, { isFriend });
    }

    /** Leaves every message authored by the user in place; group memberships are dropped. */
    removeUser(uin: number): void {
        if (uin === this.data_.botUin) {
            throw new MockValidationError('不能删除 mock bot 账号');
        }

        this.requireUser(uin);

        for (const group of this.data_.groups) {
            if (group.ownerUin === uin) {
                throw new MockValidationError(
                    `用户 ${uin} 是群 ${group.groupId} 的群主，请先转让群主或解散该群`,
                );
            }
        }

        for (const group of this.data_.groups) {
            group.members = group.members.filter((entry) => entry.uin !== uin);
        }

        this.data_.users = this.data_.users.filter((entry) => entry.uin !== uin);
        this.usersByUin.delete(uin);
        this.publish({ type: 'contacts' });
    }

    private replaceUser(previous: MockUser, next: MockUser): void {
        const index = this.data_.users.indexOf(previous);

        if (index < 0) {
            throw new MockNotFoundError(`mock 世界中不存在用户 ${previous.uin}`);
        }

        this.data_.users[index] = next;
        this.usersByUin.set(next.uin, next);
        this.publish({ type: 'contacts' });
    }

    // ── Groups and members ───────────────────────────────────────────────────

    get groups(): readonly MockGroup[] {
        return this.data_.groups;
    }

    group(groupId: number): MockGroup | undefined {
        return this.groupsById.get(groupId);
    }

    requireGroup(groupId: number): MockGroup {
        const found = this.groupsById.get(groupId);

        if (!found) {
            throw new MockNotFoundError(`mock 世界中不存在群 ${groupId}`);
        }

        return found;
    }

    member(groupId: number, uin: number): MockMember | undefined {
        return this.groupsById.get(groupId)?.members.find((entry) => entry.uin === uin);
    }

    botMember(groupId: number): MockMember | undefined {
        return this.member(groupId, this.data_.botUin);
    }

    /** The role the bot holds in a group; undefined when it is not a member. */
    botRole(groupId: number): MockRole | undefined {
        return this.botMember(groupId)?.role;
    }

    isGroupAllMuted(group: MockGroup, now = nowSeconds()): boolean {
        return group.allMutedUntil === MUTE_PERMANENT || group.allMutedUntil > now;
    }

    isMuted(member: MockMember, now = nowSeconds()): boolean {
        return member.shutUpUntil === MUTE_PERMANENT || member.shutUpUntil > now;
    }

    /**
     * True when `operatorUin` outranks `targetUin` in the group. QQ lets an
     * admin act on ordinary members only; the owner outranks everyone but
     * cannot act on themselves through this check.
     */
    outranks(group: MockGroup, operatorUin: number, targetUin: number): boolean {
        const operator = group.members.find((entry) => entry.uin === operatorUin);

        if (!operator) {
            return false;
        }

        if (operatorUin === targetUin) {
            return false;
        }

        const target = group.members.find((entry) => entry.uin === targetUin);
        return roleRank(operator.role) > roleRank(target?.role ?? 'member');
    }

    addGroup(input: AddGroupInput): MockGroup {
        if (!isMockUin(input.groupId)) {
            throw new MockValidationError(`群号必须是 5～10 位数字：${String(input.groupId)}`);
        }

        if (this.groupsById.has(input.groupId)) {
            throw new MockValidationError(`群 ${input.groupId} 已存在`);
        }

        this.requireUser(input.ownerUin);
        const now = nowSeconds();
        const created: MockGroup = {
            groupId: input.groupId,
            name: requireText(input.name, '群名', 64),
            ownerUin: input.ownerUin,
            announcement: optionalText(input.announcement, '公告'),
            description: optionalText(input.description, '简介'),
            allMutedUntil: 0,
            remark: '',
            createTime: now,
            memberMax: optionalCount(input.memberMax, '群人数上限', 2000) || 200,
            members: [
                {
                    uin: input.ownerUin,
                    role: 'owner',
                    card: '',
                    title: '',
                    joinTime: now,
                    shutUpUntil: 0,
                },
            ],
        };
        this.data_.groups.push(created);
        this.groupsById.set(created.groupId, created);
        this.publish({ type: 'contacts' });
        return created;
    }

    updateGroup(groupId: number, patch: Partial<AddGroupInput & { remark?: string }>): MockGroup {
        const group = this.requireGroup(groupId);
        const next: MockGroup = {
            ...group,
            ...(patch.name !== undefined ? { name: requireText(patch.name, '群名', 64) } : {}),
            ...(patch.announcement !== undefined
                ? { announcement: optionalText(patch.announcement, '公告') }
                : {}),
            ...(patch.description !== undefined
                ? { description: optionalText(patch.description, '简介') }
                : {}),
            ...(patch.remark !== undefined ? { remark: optionalText(patch.remark, '群备注') } : {}),
            ...(patch.memberMax !== undefined
                ? { memberMax: optionalCount(patch.memberMax, '群人数上限', 2000) || 200 }
                : {}),
        };

        if (next.members.length > next.memberMax) {
            throw new MockValidationError('群人数上限不能小于当前成员数');
        }

        if (patch.ownerUin !== undefined && patch.ownerUin !== group.ownerUin) {
            this.transferOwnership(next, patch.ownerUin);
        }

        this.replaceGroup(group, next);
        return next;
    }

    private transferOwnership(group: MockGroup, ownerUin: number): void {
        if (!group.members.some((entry) => entry.uin === ownerUin)) {
            throw new MockValidationError(`新群主 ${ownerUin} 必须是群成员`);
        }

        for (const entry of group.members) {
            if (entry.role === 'owner') {
                entry.role = 'admin';
            }
        }

        group.ownerUin = ownerUin;
        group.members.find((entry) => entry.uin === ownerUin)!.role = 'owner';
    }

    /** Dissolves the group. Members' departures are the caller's business (events). */
    removeGroup(groupId: number): void {
        this.requireGroup(groupId);
        this.data_.groups = this.data_.groups.filter((entry) => entry.groupId !== groupId);
        this.groupsById.delete(groupId);
        this.publish({ type: 'contacts' });
    }

    setGroupMuteAll(groupId: number, until: number): MockGroup {
        const group = this.requireGroup(groupId);
        const next: MockGroup = { ...group, allMutedUntil: until };
        this.replaceGroup(group, next);
        return next;
    }

    addMember(groupId: number, uin: number, role: 'admin' | 'member' = 'member'): MockMember {
        const group = this.requireGroup(groupId);
        this.requireUser(uin);

        if (group.members.some((entry) => entry.uin === uin)) {
            throw new MockValidationError(`用户 ${uin} 已经是群 ${groupId} 的成员`);
        }

        if (group.members.length >= group.memberMax) {
            throw new MockValidationError(`群 ${groupId} 成员已满（${group.memberMax}）`);
        }

        const created: MockMember = {
            uin,
            role,
            card: '',
            title: '',
            joinTime: nowSeconds(),
            shutUpUntil: 0,
        };
        const next = { ...group, members: [...group.members, created] };
        this.replaceGroup(group, next);
        return created;
    }

    updateMember(groupId: number, uin: number, patch: Partial<MockMember>): MockMember {
        const group = this.requireGroup(groupId);
        const current = this.member(groupId, uin);

        if (!current) {
            throw new MockNotFoundError(`用户 ${uin} 不是群 ${groupId} 的成员`);
        }

        const next: MockMember = {
            ...current,
            ...(patch.role !== undefined ? { role: patch.role } : {}),
            ...(patch.card !== undefined ? { card: optionalText(patch.card, '群名片', 64) } : {}),
            ...(patch.title !== undefined
                ? { title: optionalText(patch.title, '群头衔', 18) }
                : {}),
            ...(patch.shutUpUntil !== undefined
                ? { shutUpUntil: optionalCount(patch.shutUpUntil, '禁言到期时间', MUTE_PERMANENT) }
                : {}),
        };
        const nextGroup: MockGroup = {
            ...group,
            members: group.members.map((entry) => (entry.uin === uin ? next : entry)),
        };

        if (current.role === 'owner' && next.role !== 'owner') {
            throw new MockValidationError('群主不能被直接改为其他角色，请使用转让群主');
        }

        if (next.role === 'owner' && current.role !== 'owner') {
            this.transferOwnership(nextGroup, uin);
        }

        this.replaceGroup(group, nextGroup);
        return next;
    }

    removeMember(groupId: number, uin: number): void {
        const group = this.requireGroup(groupId);

        if (!group.members.some((entry) => entry.uin === uin)) {
            throw new MockNotFoundError(`用户 ${uin} 不是群 ${groupId} 的成员`);
        }

        const remaining = group.members.filter((entry) => entry.uin !== uin);
        const next: MockGroup = { ...group, members: remaining };

        if (remaining.length === 0) {
            this.removeGroup(groupId);
            return;
        }

        if (group.ownerUin === uin) {
            this.promoteSuccessor(next);
        }

        this.replaceGroup(group, next);
    }

    /** The longest-standing admin inherits the group; failing that, the longest-standing member. */
    private promoteSuccessor(group: MockGroup): void {
        const successor =
            [...group.members].filter((entry) => entry.role === 'admin').sort(byJoinTime)[0] ??
            [...group.members].sort(byJoinTime)[0];

        if (!successor) {
            return;
        }

        successor.role = 'owner';
        group.ownerUin = successor.uin;
    }

    private replaceGroup(previous: MockGroup, next: MockGroup): void {
        const index = this.data_.groups.indexOf(previous);

        if (index < 0) {
            throw new MockNotFoundError(`mock 世界中不存在群 ${previous.groupId}`);
        }

        this.data_.groups[index] = next;
        this.groupsById.set(next.groupId, next);
        this.publish({ type: 'contacts' });
    }

    // ── Messages ─────────────────────────────────────────────────────────────

    get messages(): readonly MockMessage[] {
        return this.data_.messages;
    }

    message(id: string): MockMessage | undefined {
        return this.messagesById.get(id);
    }

    systemLine(id: string): MockSystemLine | undefined {
        return this.linesById.get(id);
    }

    /** Any entry by id, message or system line. */
    entry(id: string): MockConversationEntry | undefined {
        const message = this.messagesById.get(id);

        if (message) {
            return { kind: 'message', ...message };
        }

        const line = this.linesById.get(id);
        return line ? { kind: 'system', ...line } : undefined;
    }

    requireMessage(id: string): MockMessage {
        const found = this.messagesById.get(id);

        if (!found) {
            throw new MockNotFoundError(`mock 世界中不存在消息 ${id}`);
        }

        return found;
    }

    /** A uint32 in [1, 0xFFFFFFFF] that no stored message uses as its random. */
    allocRandom(): number {
        let value = randomInt(1, RANDOM_RANGE_MAX);

        while (this.usedMsgIds.has(value)) {
            value = randomInt(1, RANDOM_RANGE_MAX);
        }

        return value;
    }

    appendMessage(input: AppendMessageInput): MockMessage {
        if (!Array.isArray(input.elements) || input.elements.length === 0) {
            throw new MockValidationError('消息元素不能为空');
        }

        const conversation = this.conversationFor(input);
        const time = input.time ?? nowSeconds();
        const msgId = input.msgId ?? this.allocRandom();

        if (!Number.isSafeInteger(msgId) || msgId <= 0 || msgId >= RANDOM_RANGE_MAX) {
            throw new MockValidationError(
                `消息随机数必须是 1～4294967295 的整数：${String(msgId)}`,
            );
        }

        const created: MockMessage = {
            id: '',
            n: 0,
            scope: input.scope,
            ...(conversation.groupId !== undefined ? { groupId: conversation.groupId } : {}),
            ...(conversation.peerUin !== undefined ? { peerUin: conversation.peerUin } : {}),
            authorUin: input.authorUin,
            time,
            msgSeq: 0,
            msgId,
            elements: structuredClone(input.elements),
            recalled: false,
            reactions: [],
            essence: false,
        };
        const counters = this.data_.counters;

        if (input.scope === 'group') {
            created.msgSeq = bump(counters.groupSeq, String(conversation.groupId));
        } else {
            created.ntMsgSeq = bump(
                counters.privateNtSeq,
                privateCounterKey(input.scope, conversation.peerUin!, conversation.groupId),
            );
            created.msgSeq = bump(counters.senderMsgSeq, String(input.authorUin));
            created.clientSeq = bump(counters.senderClientSeq, String(input.authorUin));
        }

        created.n = bumpCountersEntry(counters);
        created.id = `m${created.n}`;
        this.data_.messages.push(created);
        this.messagesById.set(created.id, created);
        this.usedMsgIds.add(msgId);
        const key = conversationKey(conversation);
        this.publish({ type: 'message', conversationKey: key, entryId: created.id });
        return created;
    }

    /** Resolves and validates the conversation coordinates of an appended entry. */
    private conversationFor(input: {
        scope: MockScope;
        groupId?: number;
        peerUin?: number;
    }): MockConversationRef {
        switch (input.scope) {
            case 'group':
                if (!input.groupId) {
                    throw new MockValidationError('群消息必须指定 groupId');
                }

                this.requireGroup(input.groupId);
                return { kind: 'group', groupId: input.groupId };
            case 'private':
                if (!input.peerUin || input.peerUin === this.data_.botUin) {
                    throw new MockValidationError('私聊必须指定对方 QQ 号，且对方不能是 bot');
                }

                this.requireUser(input.peerUin);
                return { kind: 'private', peerUin: input.peerUin };
            case 'temp':
                if (!input.peerUin || !input.groupId) {
                    throw new MockValidationError('临时会话必须指定对方 QQ 号与来源群号');
                }

                this.requireGroup(input.groupId);
                this.requireUser(input.peerUin);
                return { kind: 'temp', peerUin: input.peerUin, groupId: input.groupId };
        }
    }

    appendSystemLine(input: AppendSystemLineInput): MockSystemLine {
        const text = requireText(input.text, '系统行', MAX_TEXT_LENGTH);

        if (input.scope !== 'private' && !input.groupId) {
            throw new MockValidationError('群内系统行必须指定 groupId');
        }

        const conversation = this.conversationFor(input);
        const created: MockSystemLine = {
            id: '',
            n: bumpCountersEntry(this.data_.counters),
            scope: input.scope,
            ...(conversation.groupId !== undefined ? { groupId: conversation.groupId } : {}),
            ...(conversation.peerUin !== undefined ? { peerUin: conversation.peerUin } : {}),
            time: input.time ?? nowSeconds(),
            text,
        };
        created.id = `s${created.n}`;
        this.data_.systemLines.push(created);
        this.linesById.set(created.id, created);
        this.publish({
            type: 'message',
            conversationKey: conversationKey(conversation),
            entryId: created.id,
        });
        return created;
    }

    findGroupMessage(groupId: number, msgSeq: number): MockMessage | undefined {
        return this.data_.messages.find(
            (entry) =>
                entry.scope === 'group' && entry.groupId === groupId && entry.msgSeq === msgSeq,
        );
    }

    /**
     * A message of a private or temp conversation. With no criteria it returns
     * the newest message of the conversation regardless of the author.
     */
    findPrivateMessage(
        peerUin: number,
        scope: 'private' | 'temp',
        match: PrivateMessageMatch & { authorUin?: number } = {},
    ): MockMessage | undefined {
        const candidates = this.data_.messages.filter(
            (entry) =>
                entry.scope === scope &&
                entry.peerUin === peerUin &&
                (match.authorUin === undefined || entry.authorUin === match.authorUin) &&
                (match.clientSeq === undefined || entry.clientSeq === match.clientSeq) &&
                (match.msgSeq === undefined || entry.msgSeq === match.msgSeq) &&
                (match.random === undefined || entry.msgId === match.random),
        );

        return candidates[candidates.length - 1];
    }

    findTempMessage(peerUin: number, groupId: number, msgSeq: number): MockMessage | undefined {
        return this.data_.messages.find(
            (entry) =>
                entry.scope === 'temp' &&
                entry.peerUin === peerUin &&
                entry.groupId === groupId &&
                entry.msgSeq === msgSeq,
        );
    }

    markRecalled(id: string, byUin: number): MockMessage {
        const message = this.requireMessage(id);

        if (message.recalled) {
            throw new MockValidationError(`消息 ${id} 已经被撤回`);
        }

        const next: MockMessage = { ...message, recalled: true, recalledBy: byUin };
        this.replaceMessage(message, next);
        return next;
    }

    setReaction(
        groupId: number,
        msgSeq: number,
        emojiId: string,
        uin: number,
        add: boolean,
    ): MockMessage | undefined {
        const message = this.findGroupMessage(groupId, msgSeq);

        if (!message) {
            return undefined;
        }

        const reactions = message.reactions
            .map((entry) =>
                entry.emojiId === emojiId
                    ? {
                          emojiId,
                          uins: add
                              ? uniqueAppend(entry.uins, uin)
                              : entry.uins.filter((u) => u !== uin),
                      }
                    : entry,
            )
            .filter((entry) => entry.uins.length > 0);

        if (add && !reactions.some((entry) => entry.emojiId === emojiId)) {
            reactions.push({ emojiId, uins: [uin] });
        }

        const next: MockMessage = { ...message, reactions };
        this.replaceMessage(message, next);
        return next;
    }

    setEssence(
        groupId: number,
        msgSeq: number,
        set: boolean,
        byUin: number,
    ): MockMessage | undefined {
        const message = this.findGroupMessage(groupId, msgSeq);

        if (!message) {
            return undefined;
        }

        const next: MockMessage = { ...message, essence: set, essenceBy: set ? byUin : undefined };
        this.replaceMessage(message, next);
        return next;
    }

    private replaceMessage(previous: MockMessage, next: MockMessage): void {
        const index = this.data_.messages.indexOf(previous);

        if (index < 0) {
            throw new MockNotFoundError(`mock 世界中不存在消息 ${previous.id}`);
        }

        this.data_.messages[index] = next;
        this.messagesById.set(next.id, next);
        this.publish({
            type: 'message_updated',
            conversationKey: this.entryKey(next),
            entryId: next.id,
        });
    }

    /** Records where each stored media reference came from, right after a bot send resolved its media. */
    attachMediaOrigins(id: string, origins: NonNullable<MockMessage['mediaOrigins']>): void {
        if (origins.length === 0) {
            return;
        }

        const message = this.requireMessage(id);
        this.replaceMessage(message, { ...message, mediaOrigins: origins });
    }

    /** The conversation key of any entry-shaped object (message or system line). */
    entryKey(entry: { scope: MockScope; groupId?: number; peerUin?: number }): string {
        return this.scopeKey(entry.scope, entry.groupId, entry.peerUin);
    }

    private scopeKey(scope: MockScope, groupId?: number, peerUin?: number): string {
        if (scope === 'group') {
            return `g_${groupId}`;
        }

        return scope === 'temp' ? tempKey(peerUin!, groupId!) : privateKey(peerUin!);
    }

    /** Every entry of a conversation in insertion order. */
    conversationEntries(key: string): MockConversationEntry[] {
        if (!parseConversationKey(key)) {
            return [];
        }

        const entries: MockConversationEntry[] = [
            ...this.data_.messages.map(
                (entry) => ({ kind: 'message', ...entry }) as MockConversationEntry,
            ),
            ...this.data_.systemLines.map(
                (entry) => ({ kind: 'system', ...entry }) as MockConversationEntry,
            ),
        ];

        return entries.filter((entry) => this.entryKey(entry) === key).sort((a, b) => a.n - b.n);
    }

    sliceConversation(key: string, beforeN?: number, limit = 50): ConversationSlice {
        const normalized = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 200) : 50;
        const all = this.conversationEntries(key);
        let end = all.length;

        if (beforeN !== undefined) {
            // The cursor is the oldest entry the client already holds; page below it.
            end = all.findIndex((entry) => entry.n >= beforeN);

            if (end < 0) {
                end = all.length;
            }
        }

        const start = Math.max(0, end - normalized);
        return { entries: all.slice(start, end), hasMore: start > 0 };
    }

    /**
     * Every conversation the tester can open: groups the bot is in, friends,
     * and anything that already has entries (including temp sessions and
     * strangers the bot messaged first).
     */
    conversations(): ConversationInfo[] {
        const infos = new Map<string, ConversationInfo>();

        const ensure = (ref: MockConversationRef): ConversationInfo => {
            const key = conversationKey(ref);
            let info = infos.get(key);

            if (!info) {
                info = { key, ref, lastN: 0, messageCount: 0 };
                infos.set(key, info);
            }

            return info;
        };

        for (const group of this.data_.groups) {
            if (group.members.some((entry) => entry.uin === this.data_.botUin)) {
                ensure({ kind: 'group', groupId: group.groupId });
            }
        }

        for (const entry of this.data_.users) {
            if (entry.isFriend) {
                ensure({ kind: 'private', peerUin: entry.uin });
            }
        }

        for (const message of this.data_.messages) {
            const info = ensure(this.refOfMessage(message));
            info.lastN = Math.max(info.lastN, message.n);
            info.messageCount += 1;
        }

        for (const line of this.data_.systemLines) {
            const info = ensure(this.refOfMessage(line));
            info.lastN = Math.max(info.lastN, line.n);
        }

        return [...infos.values()].sort((a, b) => b.lastN - a.lastN);
    }

    refOfMessage(entry: {
        scope: MockScope;
        groupId?: number;
        peerUin?: number;
    }): MockConversationRef {
        switch (entry.scope) {
            case 'group':
                return { kind: 'group', groupId: entry.groupId };
            case 'temp':
                return { kind: 'temp', peerUin: entry.peerUin, groupId: entry.groupId };
            case 'private':
                return { kind: 'private', peerUin: entry.peerUin };
        }
    }

    clearConversation(key: string): number {
        const ref = parseConversationKey(key);

        if (!ref) {
            throw new MockValidationError(`无效的会话 key：${key}`);
        }

        const removedMessages = this.data_.messages.filter((entry) => this.entryKey(entry) === key);
        const removedLines = this.data_.systemLines.filter((entry) => this.entryKey(entry) === key);

        for (const entry of removedMessages) {
            this.messagesById.delete(entry.id);
            this.usedMsgIds.delete(entry.msgId);
        }

        for (const entry of removedLines) {
            this.linesById.delete(entry.id);
        }

        this.data_.messages = this.data_.messages.filter((entry) => this.entryKey(entry) !== key);
        this.data_.systemLines = this.data_.systemLines.filter(
            (entry) => this.entryKey(entry) !== key,
        );
        this.publish({ type: 'conversation_cleared', conversationKey: key });
        return removedMessages.length + removedLines.length;
    }

    // ── Requests ─────────────────────────────────────────────────────────────

    get requests(): readonly MockRequest[] {
        return this.data_.requests;
    }

    request(flag: string): MockRequest | undefined {
        return this.requestsByFlag.get(flag);
    }

    pendingRequests(): MockRequest[] {
        return this.data_.requests.filter((entry) => entry.status === 'pending');
    }

    /** Pending join requests (`group_add`) and self-invitations (`group_invite`) as QQ would list them. */
    pendingGroupRequests(): MockRequest[] {
        return this.pendingRequests().filter(
            (entry) => entry.type === 'group_add' || entry.type === 'group_invite',
        );
    }

    addRequest(input: AddRequestInput): MockRequest {
        this.requireUser(input.fromUin);

        if (input.type !== 'friend' && input.groupId === undefined) {
            throw new MockValidationError('群请求必须指定 groupId');
        }

        if (input.type !== 'friend') {
            this.requireGroup(input.groupId!);
        }

        if (input.type === 'group_invite') {
            if (!this.member(input.groupId!, input.fromUin)) {
                throw new MockValidationError(
                    `用户 ${input.fromUin} 不是群 ${input.groupId} 的成员，无法邀请 bot`,
                );
            }

            if (this.botMember(input.groupId!)) {
                throw new MockValidationError(`bot 已经在群 ${input.groupId} 中，无法再次被邀请`);
            }
        }

        const sequence = bumpRequestCounter(this.data_.counters);
        const created: MockRequest = {
            flag: `mock-req-${sequence}`,
            sequence,
            type: input.type,
            fromUin: input.fromUin,
            ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
            comment: optionalText(input.comment, '验证信息', 256),
            status: 'pending',
            time: input.time ?? nowSeconds(),
        };
        this.data_.requests.push(created);
        this.requestsByFlag.set(created.flag, created);
        this.publish({ type: 'requests' });
        return created;
    }

    setRequestStatus(
        flag: string,
        status: Exclude<MockRequestStatus, 'pending'>,
        resolvedBy: 'bot' | 'tester',
        reason = '',
    ): MockRequest {
        const request = this.requestsByFlag.get(flag);

        if (!request) {
            throw new MockNotFoundError(`mock 世界中不存在请求 ${flag}`);
        }

        if (request.status !== 'pending') {
            throw new MockValidationError(`请求 ${flag} 已经处理过（${request.status}）`);
        }

        const index = this.data_.requests.indexOf(request);
        const next: MockRequest = { ...request, status, resolvedBy, ...(reason ? { reason } : {}) };
        this.data_.requests[index] = next;
        this.requestsByFlag.set(flag, next);
        this.publish({ type: 'requests' });
        return next;
    }

    // ── Media ────────────────────────────────────────────────────────────────

    get media(): readonly MockMediaRecord[] {
        return this.data_.media;
    }

    mediaRecord(id: string): MockMediaRecord | undefined {
        return this.mediaRecords.get(id);
    }

    addMedia(record: MockMediaRecord): MockMediaRecord {
        if (!/^[0-9a-f]{32}$/.test(record.id)) {
            throw new MockValidationError(`媒体 id 必须是 32 位小写十六进制：${record.id}`);
        }

        if (this.mediaRecords.has(record.id)) {
            throw new MockValidationError(`媒体 ${record.id} 已存在`);
        }

        this.data_.media.push(record);
        this.mediaRecords.set(record.id, record);
        this.publish({ type: 'media' });
        return record;
    }

    // ── Bot status and batch generation ──────────────────────────────────────

    setBotStatus(status: NonNullable<MockWorldData['botStatus']>): void {
        this.data_.botStatus = status;
        this.publish({ type: 'contacts' });
    }

    /** Adds generated users; ids never collide with users the world already has. */
    generateUsers(options: GenerateUsersOptions): MockUser[] {
        const created = generateUsers(
            this.data_.users.map((entry) => entry.uin),
            options,
        );

        for (const entry of created) {
            this.data_.users.push(entry);
            this.usersByUin.set(entry.uin, entry);
        }

        this.publish({ type: 'contacts' });
        return created;
    }

    // ── Index maintenance ────────────────────────────────────────────────────

    private reindex(): void {
        this.usersByUin.clear();
        this.groupsById.clear();
        this.messagesById.clear();
        this.linesById.clear();
        this.requestsByFlag.clear();
        this.mediaRecords.clear();
        this.usedMsgIds.clear();

        for (const entry of this.data_.users) {
            this.usersByUin.set(entry.uin, entry);
        }

        for (const entry of this.data_.groups) {
            this.groupsById.set(entry.groupId, entry);
        }

        for (const entry of this.data_.messages) {
            this.messagesById.set(entry.id, entry);
            this.usedMsgIds.add(entry.msgId);
        }

        for (const entry of this.data_.systemLines) {
            this.linesById.set(entry.id, entry);
        }

        for (const entry of this.data_.requests) {
            this.requestsByFlag.set(entry.flag, entry);
        }

        for (const entry of this.data_.media) {
            this.mediaRecords.set(entry.id, entry);
        }
    }

    private publish(change: MockChange): void {
        this.version_ += 1;

        for (const listener of [...this.listeners]) {
            listener({ ...change, version: this.version_ });
        }
    }
}

function bump(bucket: Record<string, number>, key: string): number {
    const value = (bucket[key] ?? 0) + 1;
    bucket[key] = value;
    return value;
}

function bumpCountersEntry(counters: MockWorldData['counters']): number {
    counters.entry = (counters.entry ?? 0) + 1;
    return counters.entry;
}

function bumpRequestCounter(counters: MockWorldData['counters']): number {
    counters.request = (counters.request ?? 0) + 1;
    return counters.request;
}

function uniqueAppend(uins: number[], uin: number): number[] {
    return uins.includes(uin) ? uins : [...uins, uin];
}

function byJoinTime(a: MockMember, b: MockMember): number {
    return a.joinTime - b.joinTime || a.uin - b.uin;
}
