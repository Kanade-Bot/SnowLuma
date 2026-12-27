import type { MessageElement } from '@snowluma/protocol/events';
import { MockValidationError } from '../errors';
import { isMockUin, isRecord } from './guards';
import { MUTE_PERMANENT, MOCK_WORLD_FORMAT } from './types';
import type {
    MockCounters,
    MockGroup,
    MockMediaRecord,
    MockMessage,
    MockRequest,
    MockRole,
    MockScope,
    MockSex,
    MockSystemLine,
    MockUser,
    MockWorldData,
} from './types';

const SCOPES: readonly MockScope[] = ['group', 'private', 'temp'];
const ROLES: readonly MockRole[] = ['owner', 'admin', 'member'];
const SEXES: readonly MockSex[] = ['male', 'female', 'unknown'];
const REQUEST_TYPES: readonly MockRequest['type'][] = ['friend', 'group_add', 'group_invite'];
const REQUEST_STATUSES: readonly MockRequest['status'][] = ['pending', 'approved', 'rejected'];
const ELEMENT_TYPES: readonly string[] = [
    'text',
    'at',
    'face',
    'reply',
    'json',
    'xml',
    'markdown',
    'inline_keyboard',
    'forward',
    'image',
    'record',
    'video',
    'mface',
    'file',
    'poke',
    'flash_file',
];

type FieldKind = 'string' | 'number' | 'boolean';

/** Fields whose type is checked when present; every other field stays open. */
const ELEMENT_FIELDS: Record<string, Record<string, FieldKind>> = {
    text: { text: 'string' },
    at: { targetUin: 'number', uid: 'string', text: 'string' },
    face: { faceId: 'number', large: 'boolean', resultId: 'string' },
    reply: {
        replySeq: 'number',
        replyMessageId: 'number',
        replySenderUin: 'number',
        replyTime: 'number',
        replyRandom: 'number',
    },
    json: { text: 'string' },
    xml: { text: 'string', subType: 'number' },
    markdown: { text: 'string' },
    forward: {
        resId: 'string',
        forwardSource: 'string',
        forwardSummary: 'string',
        forwardPrompt: 'string',
    },
    image: {
        imageUrl: 'string',
        url: 'string',
        fileId: 'string',
        fileName: 'string',
        fileSize: 'number',
        subType: 'number',
        summary: 'string',
        width: 'number',
        height: 'number',
        flash: 'boolean',
        picFormat: 'number',
        md5Hex: 'string',
        sha1Hex: 'string',
    },
    record: {
        fileName: 'string',
        fileId: 'string',
        fileSize: 'number',
        fileHash: 'string',
        url: 'string',
        duration: 'number',
        voiceFormat: 'number',
        md5Hex: 'string',
        sha1Hex: 'string',
    },
    video: {
        fileName: 'string',
        fileId: 'string',
        fileSize: 'number',
        fileHash: 'string',
        url: 'string',
        thumbUrl: 'string',
        duration: 'number',
        width: 'number',
        height: 'number',
        videoFormat: 'number',
        md5Hex: 'string',
        sha1Hex: 'string',
    },
    mface: { emojiId: 'string', emojiPackageId: 'number', emojiKey: 'string', text: 'string' },
    file: {
        fileId: 'string',
        fileName: 'string',
        fileSize: 'number',
        fileHash: 'string',
        url: 'string',
        md5Hex: 'string',
        sha1Hex: 'string',
    },
    poke: { subType: 'number' },
    flash_file: {
        filesetId: 'string',
        sceneType: 'number',
        fileName: 'string',
        thumbUrl: 'string',
    },
};

function fail(path: string, message: string): never {
    throw new MockValidationError(`世界数据 ${path} ${message}`);
}

function record(value: unknown, path: string): Record<string, unknown> {
    if (!isRecord(value)) {
        fail(path, '必须是对象');
    }

    return value;
}

function array(value: unknown, path: string): unknown[] {
    if (!Array.isArray(value)) {
        fail(path, '必须是数组');
    }

    return value;
}

function number_(value: unknown, path: string, min = 0): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
        fail(path, `必须是 ≥ ${min} 的整数`);
    }

    return value;
}

function string_(value: unknown, path: string): string {
    if (typeof value !== 'string') {
        fail(path, '必须是字符串');
    }

    return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
        fail(path, `必须是 ${allowed.join(' / ')}`);
    }

    return value as T;
}

function counterRecord(value: unknown, path: string): Record<string, number> {
    const source = record(value, path);
    const out: Record<string, number> = {};

    for (const [key, raw] of Object.entries(source)) {
        out[key] = number_(raw, `${path}.${key}`);
    }

    return out;
}

function parseUser(value: unknown, path: string): MockUser {
    const raw = record(value, path);

    if (!isMockUin(raw.uin)) {
        fail(`${path}.uin`, '必须是 5～10 位数字的 QQ 号');
    }

    return {
        uin: raw.uin,
        nickname: string_(raw.nickname, `${path}.nickname`),
        remark: string_(raw.remark, `${path}.remark`),
        sex: oneOf(raw.sex, SEXES, `${path}.sex`),
        age: number_(raw.age, `${path}.age`),
        sign: string_(raw.sign, `${path}.sign`),
        level: number_(raw.level, `${path}.level`),
        isFriend: raw.isFriend === true,
    };
}

function parseMember(value: unknown, path: string): MockGroup['members'][number] {
    const raw = record(value, path);

    if (!isMockUin(raw.uin)) {
        fail(`${path}.uin`, '必须是 5～10 位数字的 QQ 号');
    }

    return {
        uin: raw.uin,
        role: oneOf(raw.role, ROLES, `${path}.role`),
        card: string_(raw.card, `${path}.card`),
        title: string_(raw.title, `${path}.title`),
        joinTime: number_(raw.joinTime, `${path}.joinTime`),
        shutUpUntil:
            number_(raw.shutUpUntil, `${path}.shutUpUntil`, 0) <= MUTE_PERMANENT
                ? number_(raw.shutUpUntil, `${path}.shutUpUntil`, 0)
                : fail(`${path}.shutUpUntil`, '超出范围'),
    };
}

function parseGroup(value: unknown, path: string): MockGroup {
    const raw = record(value, path);

    if (!isMockUin(raw.groupId)) {
        fail(`${path}.groupId`, '必须是 5～10 位数字的群号');
    }

    if (!isMockUin(raw.ownerUin)) {
        fail(`${path}.ownerUin`, '必须是 5～10 位数字的 QQ 号');
    }

    return {
        groupId: raw.groupId,
        name: string_(raw.name, `${path}.name`),
        ownerUin: raw.ownerUin,
        announcement: string_(raw.announcement, `${path}.announcement`),
        description: string_(raw.description, `${path}.description`),
        allMutedUntil: number_(raw.allMutedUntil, `${path}.allMutedUntil`),
        remark: string_(raw.remark, `${path}.remark`),
        createTime: number_(raw.createTime, `${path}.createTime`),
        memberMax: number_(raw.memberMax, `${path}.memberMax`, 1),
        members: array(raw.members, `${path}.members`).map((entry, index) =>
            parseMember(entry, `${path}.members[${index}]`),
        ),
    };
}

function assertJsonSafe(value: unknown, path: string): void {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
        return;
    }

    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            fail(path, '不能包含非有限数值');
        }

        return;
    }

    if (Array.isArray(value)) {
        value.forEach((entry, index) => assertJsonSafe(entry, `${path}[${index}]`));
        return;
    }

    if (isRecord(value)) {
        for (const [key, entry] of Object.entries(value)) {
            assertJsonSafe(entry, `${path}.${key}`);
        }

        return;
    }

    fail(path, '只能包含 JSON 值');
}

function parseElement(value: unknown, path: string): MessageElement {
    const raw = record(value, path);
    const type = oneOf(raw.type, ELEMENT_TYPES, `${path}.type`);
    assertJsonSafe(raw, path);
    const fields = ELEMENT_FIELDS[type]!;

    for (const [field, kind] of Object.entries(fields)) {
        const entry = raw[field];

        if (entry === undefined) {
            continue;
        }

        if (kind === 'number' ? typeof entry !== 'number' : typeof entry !== kind) {
            fail(
                `${path}.${field}`,
                `必须是 ${kind === 'number' ? '数字' : kind === 'string' ? '字符串' : '布尔值'}`,
            );
        }
    }

    return raw as unknown as MessageElement;
}

function parseElements(value: unknown, path: string): MessageElement[] {
    return array(value, path).map((entry, index) => parseElement(entry, `${path}[${index}]`));
}

function parseReactions(value: unknown, path: string): MockMessage['reactions'] {
    return array(value, path).map((entry, index) => {
        const raw = record(entry, `${path}[${index}]`);

        return {
            emojiId: string_(raw.emojiId, `${path}[${index}].emojiId`),
            uins: array(raw.uins, `${path}[${index}].uins`).map((uin, uinIndex) => {
                if (!isMockUin(uin)) {
                    fail(`${path}[${index}].uins[${uinIndex}]`, '必须是 QQ 号');
                }

                return uin;
            }),
        };
    });
}

function parseMessage(value: unknown, path: string): MockMessage {
    const raw = record(value, path);
    const scope = oneOf(raw.scope, SCOPES, `${path}.scope`);
    const n = number_(raw.n, `${path}.n`, 1);

    if (!isMockUin(raw.authorUin)) {
        fail(`${path}.authorUin`, '必须是 QQ 号');
    }

    if (scope === 'group' ? !isMockUin(raw.groupId) : !isMockUin(raw.peerUin)) {
        fail(scope === 'group' ? `${path}.groupId` : `${path}.peerUin`, '必须是 QQ 号或群号');
    }

    if (scope === 'temp' && !isMockUin(raw.groupId)) {
        fail(`${path}.groupId`, '临时会话必须有来源群号');
    }

    const message: MockMessage = {
        id: string_(raw.id, `${path}.id`),
        n,
        scope,
        ...(isMockUin(raw.groupId) ? { groupId: raw.groupId } : {}),
        ...(isMockUin(raw.peerUin) ? { peerUin: raw.peerUin } : {}),
        authorUin: raw.authorUin,
        time: number_(raw.time, `${path}.time`),
        msgSeq: number_(raw.msgSeq, `${path}.msgSeq`, 1),
        ...(raw.ntMsgSeq === undefined
            ? {}
            : { ntMsgSeq: number_(raw.ntMsgSeq, `${path}.ntMsgSeq`) }),
        ...(raw.clientSeq === undefined
            ? {}
            : { clientSeq: number_(raw.clientSeq, `${path}.clientSeq`) }),
        msgId: number_(raw.msgId, `${path}.msgId`, 1),
        elements: parseElements(raw.elements, `${path}.elements`),
        recalled: raw.recalled === true,
        ...(isMockUin(raw.recalledBy) ? { recalledBy: raw.recalledBy } : {}),
        reactions: parseReactions(raw.reactions ?? [], `${path}.reactions`),
        essence: raw.essence === true,
        ...(isMockUin(raw.essenceBy) ? { essenceBy: raw.essenceBy } : {}),
    };

    if (raw.mediaOrigins !== undefined) {
        message.mediaOrigins = array(raw.mediaOrigins, `${path}.mediaOrigins`).map(
            (entry, index) => {
                const origin = record(entry, `${path}.mediaOrigins[${index}]`);

                return {
                    index: number_(origin.index, `${path}.mediaOrigins[${index}].index`),
                    source: string_(origin.source, `${path}.mediaOrigins[${index}].source`),
                    mediaId: string_(origin.mediaId, `${path}.mediaOrigins[${index}].mediaId`),
                };
            },
        );
    }

    return message;
}

function parseSystemLine(value: unknown, path: string): MockSystemLine {
    const raw = record(value, path);
    const scope = oneOf(raw.scope, SCOPES, `${path}.scope`);

    return {
        id: string_(raw.id, `${path}.id`),
        n: number_(raw.n, `${path}.n`, 1),
        scope,
        ...(isMockUin(raw.groupId) ? { groupId: raw.groupId } : {}),
        ...(isMockUin(raw.peerUin) ? { peerUin: raw.peerUin } : {}),
        time: number_(raw.time, `${path}.time`),
        text: string_(raw.text, `${path}.text`),
    };
}

function parseRequest(value: unknown, path: string): MockRequest {
    const raw = record(value, path);
    const type = oneOf(raw.type, REQUEST_TYPES, `${path}.type`);

    if (type !== 'friend' && !isMockUin(raw.groupId)) {
        fail(`${path}.groupId`, '群请求必须有群号');
    }

    return {
        flag: string_(raw.flag, `${path}.flag`),
        sequence: number_(raw.sequence, `${path}.sequence`),
        type,
        ...(isMockUin(raw.fromUin)
            ? { fromUin: raw.fromUin }
            : fail(`${path}.fromUin`, '必须是 QQ 号')),
        ...(isMockUin(raw.groupId) ? { groupId: raw.groupId } : {}),
        comment: string_(raw.comment, `${path}.comment`),
        status: oneOf(raw.status, REQUEST_STATUSES, `${path}.status`),
        time: number_(raw.time, `${path}.time`),
        ...(raw.resolvedBy === 'bot' || raw.resolvedBy === 'tester'
            ? { resolvedBy: raw.resolvedBy }
            : {}),
        ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}),
    };
}

function parseMedia(value: unknown, path: string): MockMediaRecord {
    const raw = record(value, path);

    return {
        id: string_(raw.id, `${path}.id`),
        fileName: string_(raw.fileName, `${path}.fileName`),
        mime: string_(raw.mime, `${path}.mime`),
        size: number_(raw.size, `${path}.size`),
        createdAt: number_(raw.createdAt, `${path}.createdAt`),
    };
}

function parseCounters(value: unknown, path: string): MockCounters {
    const raw = record(value, path);

    return {
        groupSeq: counterRecord(raw.groupSeq, `${path}.groupSeq`),
        privateNtSeq: counterRecord(raw.privateNtSeq, `${path}.privateNtSeq`),
        senderMsgSeq: counterRecord(raw.senderMsgSeq, `${path}.senderMsgSeq`),
        senderClientSeq: counterRecord(raw.senderClientSeq, `${path}.senderClientSeq`),
        entry: number_(raw.entry, `${path}.entry`),
        request: number_(raw.request, `${path}.request`),
    };
}

/**
 * Validates untrusted JSON (persisted file, import upload) into a world
 * document. Every mismatch is reported with its path; nothing is coerced or
 * defaulted silently. Referential integrity (members exist, bot is a member
 * of its groups, counters cover the stored sequences) is checked afterwards
 * by `assertWorldConsistent`.
 */
export function parseWorldData(input: unknown): MockWorldData {
    const raw = record(input, '');

    if (raw.format !== MOCK_WORLD_FORMAT) {
        fail('format', `必须是 ${MOCK_WORLD_FORMAT}`);
    }

    if (!isMockUin(raw.botUin)) {
        fail('botUin', '必须是 5～10 位数字的 QQ 号');
    }

    const data: MockWorldData = {
        format: MOCK_WORLD_FORMAT,
        botUin: raw.botUin,
        users: array(raw.users, 'users').map((entry, index) => parseUser(entry, `users[${index}]`)),
        groups: array(raw.groups, 'groups').map((entry, index) =>
            parseGroup(entry, `groups[${index}]`),
        ),
        messages: array(raw.messages, 'messages').map((entry, index) =>
            parseMessage(entry, `messages[${index}]`),
        ),
        systemLines: array(raw.systemLines, 'systemLines').map((entry, index) =>
            parseSystemLine(entry, `systemLines[${index}]`),
        ),
        requests: array(raw.requests, 'requests').map((entry, index) =>
            parseRequest(entry, `requests[${index}]`),
        ),
        media: array(raw.media, 'media').map((entry, index) =>
            parseMedia(entry, `media[${index}]`),
        ),
        counters: parseCounters(raw.counters, 'counters'),
    };

    if (raw.botStatus !== undefined) {
        const status = record(raw.botStatus, 'botStatus');
        data.botStatus = {
            status: number_(status.status, 'botStatus.status'),
            extStatus: number_(status.extStatus, 'botStatus.extStatus'),
            batteryStatus: number_(status.batteryStatus, 'botStatus.batteryStatus'),
            setTime: number_(status.setTime, 'botStatus.setTime'),
        };
    }

    assertWorldConsistent(data);
    return data;
}

function assertWorldConsistent(data: MockWorldData): void {
    const users = new Set(data.users.map((entry) => entry.uin));

    if (!users.has(data.botUin)) {
        fail('users', `必须包含 bot 账号 ${data.botUin}`);
    }

    if (users.size !== data.users.length) {
        fail('users', '包含重复的 QQ 号');
    }

    const groups = new Set(data.groups.map((entry) => entry.groupId));

    if (groups.size !== data.groups.length) {
        fail('groups', '包含重复的群号');
    }

    data.groups.forEach((group, index) => {
        const owners = group.members.filter((entry) => entry.uin === group.ownerUin);

        if (owners.length !== 1 || owners[0]!.role !== 'owner') {
            fail(`groups[${index}]`, '群主必须是唯一持有 owner 角色的成员');
        }

        for (const member of group.members) {
            if (!users.has(member.uin)) {
                fail(`groups[${index}].members`, `引用了不存在的用户 ${member.uin}`);
            }
        }
    });

    const entries = new Set<string>();
    const ids = new Set<string>();

    for (const [index, message] of data.messages.entries()) {
        if (entries.has(message.id)) {
            fail(`messages[${index}].id`, `重复：${message.id}`);
        }

        entries.add(message.id);

        if (!users.has(message.authorUin)) {
            fail(`messages[${index}].authorUin`, `引用了不存在的用户 ${message.authorUin}`);
        }

        if (message.scope === 'group' && !groups.has(message.groupId!)) {
            fail(`messages[${index}].groupId`, `引用了不存在的群 ${message.groupId}`);
        }
    }

    for (const [index, line] of data.systemLines.entries()) {
        if (entries.has(line.id)) {
            fail(`systemLines[${index}].id`, `重复：${line.id}`);
        }

        entries.add(line.id);
    }

    for (const [index, request] of data.requests.entries()) {
        if (ids.has(request.flag)) {
            fail(`requests[${index}].flag`, `重复：${request.flag}`);
        }

        ids.add(request.flag);
    }

    for (const [index, record_] of data.media.entries()) {
        if (ids.has(record_.id)) {
            fail(`media[${index}].id`, `重复：${record_.id}`);
        }

        ids.add(record_.id);
    }
}
