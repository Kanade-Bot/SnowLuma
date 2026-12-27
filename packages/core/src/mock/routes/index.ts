import type { SseChannel } from '../../webui/sse-response';
import { createFramePusher } from '../../webui/debug-stream';
import type { MockFaultRule } from '../faults';
import type { MockRuntime } from '../runtime';
import * as actions from '../tester-actions';
import { segmentsToElements } from '../segments/to-elements';
import { toEntryDto, toGroupDto, toRequestDto, toUserDto } from '../serialize';
import { MOCK_MEDIA_MAX_BYTES, sniffMime } from '../media/store';
import { nowSeconds } from '../world/guards';
import { parseConversationKey } from '../world/conversation';
import { parseWorldData } from '../world/validate';
import { MUTE_PERMANENT } from '../world/types';
import type { MockConversationRef, MockRole } from '../world/types';
import type { Context, Hono } from 'hono';
import { identiconSvg } from './identicon';
import {
    badRequest,
    guard,
    jsonBody,
    notFound,
    optionalBoolean,
    optionalNumber,
    optionalString,
    optionalUin,
    pathId,
    pathUin,
    requireNumber,
    requireString,
    requireUin,
    RouteError,
} from './shared';

/** Raw uploads and world imports may be larger than ordinary JSON bodies. */
const IMPORT_BODY_LIMIT = 64 * 1024 * 1024;
const ROLES: readonly MockRole[] = ['owner', 'admin', 'member'];

type Sse = (c: Context, start: (channel: SseChannel) => void) => Response;

function refOfKey(key: string): MockConversationRef {
    const ref = parseConversationKey(key);

    if (!ref) {
        throw notFound(`无效的会话 key：${key}`);
    }

    return ref;
}

function roleOf(value: unknown, field: string): MockRole {
    if (typeof value !== 'string' || !ROLES.includes(value as MockRole)) {
        throw badRequest(`${field} 必须是 owner / admin / member`);
    }

    return value as MockRole;
}

export function registerMockRoutes(app: Hono, rt: MockRuntime, sse: Sse): void {
    const { world } = rt;

    // ── Status and world ─────────────────────────────────────────────────────

    app.get(
        '/api/mock/status',
        guard((c) =>
            Promise.resolve(
                c.json({
                    mode: 'mock',
                    bot: { uin: world.botUin, nickname: world.bot().nickname },
                    online: rt.online,
                    mediaBase: rt.mediaBase,
                    worldVersion: world.version,
                    counts: {
                        users: world.users.length,
                        friends: world.friends().length,
                        groups: world.groups.length,
                        messages: world.messages.length,
                        pendingRequests: world.pendingRequests().length,
                    },
                    activeFaults: rt.faults.list().filter((rule) => rule.enabled).length,
                }),
            ),
        ),
    );

    app.get(
        '/api/mock/world',
        guard((c) =>
            Promise.resolve(
                c.json({
                    version: world.version,
                    botUin: world.botUin,
                    online: rt.online,
                    ...(world.data.botStatus ? { botStatus: world.data.botStatus } : {}),
                    users: world.users.map((user) => toUserDto(world, user)),
                    groups: world.groups.map((group) => toGroupDto(world, group)),
                    requests: world.requests.map((request) => toRequestDto(world, request)),
                }),
            ),
        ),
    );

    app.get(
        '/api/mock/world/export',
        guard((c) => Promise.resolve(c.json(world.export()))),
    );

    app.post(
        '/api/mock/world/import',
        guard(async (c) => {
            const body = await jsonBody(c, IMPORT_BODY_LIMIT);
            await rt.import(body);
            return c.json({ success: true, version: world.version });
        }),
    );

    app.post(
        '/api/mock/world/reset',
        guard(async (c) => {
            const body = await jsonBody(c, IMPORT_BODY_LIMIT);
            const seed = body.seed === undefined ? undefined : parseWorldData(body.seed);
            await rt.reset(seed);
            return c.json({ success: true, version: world.version });
        }),
    );

    // ── Users and friends ────────────────────────────────────────────────────

    app.get(
        '/api/mock/users',
        guard((c) =>
            Promise.resolve(c.json({ users: world.users.map((user) => toUserDto(world, user)) })),
        ),
    );

    app.post(
        '/api/mock/users/generate',
        guard(async (c) => {
            const body = await jsonBody(c);
            const created = world.generateUsers({
                count: requireNumber(body.count, 'count'),
                seed: requireString(body.seed, 'seed', 256),
                ...(optionalBoolean(body.friend, 'friend') !== undefined
                    ? { friend: body.friend as boolean }
                    : {}),
            });
            return c.json({ success: true, users: created.map((user) => toUserDto(world, user)) });
        }),
    );

    app.post(
        '/api/mock/users',
        guard(async (c) => {
            const body = await jsonBody(c);
            const user = world.addUser({
                uin: requireUin(body.uin, 'uin'),
                nickname: requireString(body.nickname, 'nickname', 128),
                ...(optionalString(body.remark, 'remark', 256) !== undefined
                    ? { remark: body.remark as string }
                    : {}),
                ...(typeof body.sex === 'string'
                    ? { sex: body.sex as 'male' | 'female' | 'unknown' }
                    : {}),
                ...(optionalNumber(body.age, 'age') !== undefined
                    ? { age: body.age as number }
                    : {}),
                ...(optionalString(body.sign, 'sign') !== undefined
                    ? { sign: body.sign as string }
                    : {}),
                ...(optionalNumber(body.level, 'level') !== undefined
                    ? { level: body.level as number }
                    : {}),
                ...(optionalBoolean(body.isFriend, 'isFriend') !== undefined
                    ? { isFriend: body.isFriend as boolean }
                    : {}),
            });
            return c.json({ success: true, user: toUserDto(world, user) }, 201);
        }),
    );

    app.patch(
        '/api/mock/users/:uin',
        guard(async (c) => {
            const uin = pathUin(c, 'uin');
            const body = await jsonBody(c);
            const user = world.updateUser(uin, {
                ...(optionalString(body.nickname, 'nickname', 128) !== undefined
                    ? { nickname: body.nickname as string }
                    : {}),
                ...(body.remark !== undefined
                    ? { remark: optionalString(body.remark, 'remark', 256) ?? '' }
                    : {}),
                ...(typeof body.sex === 'string'
                    ? { sex: body.sex as 'male' | 'female' | 'unknown' }
                    : {}),
                ...(optionalNumber(body.age, 'age') !== undefined
                    ? { age: body.age as number }
                    : {}),
                ...(body.sign !== undefined
                    ? { sign: optionalString(body.sign, 'sign') ?? '' }
                    : {}),
                ...(optionalNumber(body.level, 'level') !== undefined
                    ? { level: body.level as number }
                    : {}),
                ...(optionalBoolean(body.isFriend, 'isFriend') !== undefined
                    ? { isFriend: body.isFriend as boolean }
                    : {}),
            });
            return c.json({ success: true, user: toUserDto(world, user) });
        }),
    );

    app.delete(
        '/api/mock/users/:uin',
        guard(async (c) => {
            world.removeUser(pathUin(c, 'uin'));
            return c.json({ success: true });
        }),
    );

    for (const [method, isFriend] of [
        ['post', true],
        ['delete', false],
    ] as const) {
        app.on(
            method,
            '/api/mock/friends/:uin',
            guard((c) => {
                const user = world.setFriend(pathUin(c, 'uin'), isFriend);
                return Promise.resolve(c.json({ success: true, user: toUserDto(world, user) }));
            }),
        );
    }

    // ── Groups and members ───────────────────────────────────────────────────

    app.post(
        '/api/mock/groups',
        guard(async (c) => {
            const body = await jsonBody(c);
            const group = world.addGroup({
                groupId: requireUin(body.groupId, 'groupId'),
                name: requireString(body.name, 'name', 64),
                ownerUin: requireUin(body.ownerUin, 'ownerUin'),
                ...(optionalString(body.announcement, 'announcement') !== undefined
                    ? { announcement: body.announcement as string }
                    : {}),
                ...(optionalString(body.description, 'description') !== undefined
                    ? { description: body.description as string }
                    : {}),
                ...(optionalNumber(body.memberMax, 'memberMax') !== undefined
                    ? { memberMax: body.memberMax as number }
                    : {}),
            });
            return c.json({ success: true, group: toGroupDto(world, group) }, 201);
        }),
    );

    app.patch(
        '/api/mock/groups/:id',
        guard(async (c) => {
            const groupId = pathUin(c, 'id');
            const body = await jsonBody(c);
            const operatorUin =
                optionalUin(body.operatorUin, 'operatorUin') ??
                world.requireGroup(groupId).ownerUin;

            if (body.name !== undefined) {
                await actions.renameGroupAsUser(rt, {
                    groupId,
                    name: requireString(body.name, 'name', 64),
                    operatorUin,
                });
            }

            if (body.allMutedUntil !== undefined) {
                const until = requireNumber(body.allMutedUntil, 'allMutedUntil');
                await actions.muteAll(rt, { groupId, enable: until !== 0, operatorUin });
            }

            const patch: Parameters<MockRuntime['world']['updateGroup']>[1] = {};

            for (const field of ['announcement', 'description', 'remark'] as const) {
                if (body[field] !== undefined) {
                    patch[field] = optionalString(body[field], field) ?? '';
                }
            }

            if (body.memberMax !== undefined) {
                patch.memberMax = requireNumber(body.memberMax, 'memberMax');
            }

            if (body.ownerUin !== undefined) {
                patch.ownerUin = requireUin(body.ownerUin, 'ownerUin');
            }

            if (Object.keys(patch).length > 0) {
                world.updateGroup(groupId, patch);
            }

            return c.json({ success: true, group: toGroupDto(world, world.requireGroup(groupId)) });
        }),
    );

    app.delete(
        '/api/mock/groups/:id',
        guard(async (c) => {
            const groupId = pathUin(c, 'id');
            const owner = world.requireGroup(groupId).ownerUin;
            await actions.disbandGroup(rt, { groupId, operatorUin: owner });
            return c.json({ success: true });
        }),
    );

    app.post(
        '/api/mock/groups/:id/members',
        guard(async (c) => {
            const groupId = pathUin(c, 'id');
            const body = await jsonBody(c);
            const uin = requireUin(body.uin, 'uin');
            const joinType = body.joinType === 'invite' ? 'invite' : 'approve';
            await actions.memberJoin(rt, {
                groupId,
                uin,
                joinType,
                ...(optionalUin(body.operatorUin, 'operatorUin') !== undefined
                    ? { operatorUin: body.operatorUin as number }
                    : {}),
            });
            return c.json(
                { success: true, group: toGroupDto(world, world.requireGroup(groupId)) },
                201,
            );
        }),
    );

    app.patch(
        '/api/mock/groups/:id/members/:uin',
        guard(async (c) => {
            const groupId = pathUin(c, 'id');
            const uin = pathUin(c, 'uin');
            const body = await jsonBody(c);
            const operatorUin =
                optionalUin(body.operatorUin, 'operatorUin') ??
                world.requireGroup(groupId).ownerUin;

            if (body.card !== undefined) {
                await actions.cardChangeAsUser(rt, {
                    groupId,
                    uin,
                    card: optionalString(body.card, 'card', 64) ?? '',
                    operatorUin,
                });
            }

            if (body.title !== undefined) {
                await actions.titleChangeAsUser(rt, {
                    groupId,
                    uin,
                    title: optionalString(body.title, 'title', 18) ?? '',
                    operatorUin,
                });
            }

            if (body.shutUpUntil !== undefined) {
                const until = requireNumber(body.shutUpUntil, 'shutUpUntil');
                const duration =
                    until === 0
                        ? 0
                        : until >= MUTE_PERMANENT
                          ? MUTE_PERMANENT
                          : Math.max(1, until - nowSeconds());
                await actions.muteMember(rt, { groupId, uin, operatorUin, duration });
            }

            if (body.role !== undefined) {
                const role = roleOf(body.role, 'role');
                const current = world.member(groupId, uin)?.role;

                if (role === 'owner') {
                    world.updateGroup(groupId, { ownerUin: uin });
                } else if (current !== 'owner' && current !== role) {
                    await actions.setAdminAsUser(rt, {
                        groupId,
                        uin,
                        enable: role === 'admin',
                        operatorUin,
                    });
                }
            }

            return c.json({ success: true, group: toGroupDto(world, world.requireGroup(groupId)) });
        }),
    );

    app.delete(
        '/api/mock/groups/:id/members/:uin',
        guard(async (c) => {
            const groupId = pathUin(c, 'id');
            const uin = pathUin(c, 'uin');
            const leaveType = c.req.query('leaveType') === 'kick' ? 'kick' : 'leave';
            await actions.memberLeave(rt, {
                groupId,
                uin,
                leaveType,
                ...(leaveType === 'kick'
                    ? {
                          operatorUin:
                              Number(c.req.query('operatorUin')) ||
                              world.requireGroup(groupId).ownerUin,
                      }
                    : {}),
            });
            return c.json({ success: true });
        }),
    );

    // ── Conversations and messages ───────────────────────────────────────────

    app.get(
        '/api/mock/conversations',
        guard((c) => Promise.resolve(c.json({ conversations: rt.conversations() }))),
    );

    app.post(
        '/api/mock/conversations/:key/read',
        guard((c) => {
            rt.markRead(pathId(c, 'key'));
            return Promise.resolve(c.json({ success: true, unread: 0 }));
        }),
    );

    app.get(
        '/api/mock/conversations/:key/messages',
        guard((c) => {
            const key = pathId(c, 'key');
            refOfKey(key);
            const beforeRaw = c.req.query('before');
            const beforeN = beforeRaw === undefined ? undefined : Number(beforeRaw);
            const limitRaw = c.req.query('limit');
            const slice = rt.entries(
                key,
                beforeN,
                limitRaw === undefined
                    ? undefined
                    : Math.max(1, Math.min(200, Number(limitRaw) || 50)),
            );
            // Opening a conversation is reading it.
            rt.markRead(key);
            return Promise.resolve(c.json({ entries: slice.entries, hasMore: slice.hasMore }));
        }),
    );

    app.post(
        '/api/mock/conversations/:key/messages',
        guard(async (c) => {
            const ref = refOfKey(pathId(c, 'key'));
            const body = await jsonBody(c);
            const authorUin = requireUin(body.authorUin, 'authorUin');

            if (body.content === undefined) {
                throw badRequest('缺少消息内容 content');
            }

            const senderRole =
                body.senderRole === undefined ? undefined : roleOf(body.senderRole, 'senderRole');
            const elements = await segmentsToElements(
                body.content,
                {
                    world,
                    conversation: ref,
                    importMedia: async (source, hint) => {
                        const record = await rt.media.importSource(source, hint);

                        if (!world.mediaRecord(record.id)) {
                            world.addMedia(record);
                        }

                        return record.id;
                    },
                },
                {
                    autoEscape: optionalBoolean(body.autoEscape, 'autoEscape'),
                    replyTo: optionalString(body.replyTo, 'replyTo', 32),
                },
            );
            const message = await actions.sendAsUser(rt, {
                conversation: ref,
                authorUin,
                elements,
                senderRole,
            });
            return c.json({ success: true, entry: toEntryDto(world, rt.media, message) }, 201);
        }),
    );

    app.delete(
        '/api/mock/conversations/:key/messages',
        guard((c) => {
            const key = pathId(c, 'key');
            refOfKey(key);
            return Promise.resolve(
                c.json({ success: true, removed: world.clearConversation(key) }),
            );
        }),
    );

    const messageAction = (
        path: string,
        run: (messageId: string, body: Record<string, unknown>) => Promise<Record<string, unknown>>,
    ) =>
        app.post(
            path,
            guard(async (c) => {
                const result = await run(pathId(c, 'id'), await jsonBody(c));
                return c.json({ success: true, ...result });
            }),
        );

    messageAction('/api/mock/messages/:id/recall', async (id, body) => {
        const message = await actions.recallAsUser(rt, {
            messageId: id,
            ...(optionalUin(body.operatorUin, 'operatorUin') !== undefined
                ? { operatorUin: body.operatorUin as number }
                : {}),
        });
        return { entry: toEntryDto(world, rt.media, message) };
    });

    messageAction('/api/mock/messages/:id/react', async (id, body) => {
        const message = await actions.reactAsUser(rt, {
            messageId: id,
            uin: requireUin(body.uin, 'uin'),
            emojiId: requireString(body.emojiId, 'emojiId', 64),
            add: optionalBoolean(body.add, 'add') ?? true,
        });
        return { entry: toEntryDto(world, rt.media, message) };
    });

    messageAction('/api/mock/messages/:id/essence', async (id, body) => {
        const message = await actions.setEssenceAsUser(rt, {
            messageId: id,
            operatorUin: requireUin(body.operatorUin, 'operatorUin'),
            set: optionalBoolean(body.set, 'set') ?? true,
        });
        return { entry: toEntryDto(world, rt.media, message) };
    });

    // ── Stand-alone events ───────────────────────────────────────────────────

    app.post(
        '/api/mock/events/poke',
        guard(async (c) => {
            const body = await jsonBody(c);
            await actions.pokeAsUser(rt, {
                conversation: refOfKey(requireString(body.conversationKey, 'conversationKey', 64)),
                fromUin: requireUin(body.fromUin, 'fromUin'),
                ...(optionalUin(body.targetUin, 'targetUin') !== undefined
                    ? { targetUin: body.targetUin as number }
                    : {}),
            });
            return c.json({ success: true });
        }),
    );

    app.post(
        '/api/mock/events/input-status',
        guard(async (c) => {
            const body = await jsonBody(c);
            await actions.inputStatusAsUser(rt, {
                peerUin: requireUin(body.peerUin, 'peerUin'),
                eventType: requireNumber(body.eventType, 'eventType'),
            });
            return c.json({ success: true });
        }),
    );

    app.post(
        '/api/mock/events/profile-like',
        guard(async (c) => {
            const body = await jsonBody(c);
            await actions.profileLikeAsUser(rt, {
                fromUin: requireUin(body.fromUin, 'fromUin'),
                times: requireNumber(body.times, 'times'),
            });
            return c.json({ success: true });
        }),
    );

    app.post(
        '/api/mock/events/bot-offline',
        guard(async (c) => {
            const body = await jsonBody(c);
            await rt.botOffline(
                optionalString(body.tag, 'tag', 64) ?? 'MOCK_FORCE_OFFLINE',
                optionalString(body.message, 'message', 256) ?? 'mock：账号被强制下线',
            );
            return c.json({ success: true });
        }),
    );

    app.post(
        '/api/mock/events/session',
        guard(async (c) => {
            const body = await jsonBody(c);
            const online = optionalBoolean(body.online, 'online');

            if (online === undefined) {
                throw badRequest('online 必须是布尔值');
            }

            const changed = rt.setOnline(online);
            return c.json({ success: true, online: rt.online, changed });
        }),
    );

    // ── Requests ─────────────────────────────────────────────────────────────

    app.post(
        '/api/mock/requests',
        guard(async (c) => {
            const body = await jsonBody(c);
            const fromUin = requireUin(body.fromUin, 'fromUin');
            const comment = optionalString(body.comment, 'comment', 256) ?? '';

            if (body.type === 'friend') {
                await actions.createFriendRequest(rt, { fromUin, comment });
            } else if (body.type === 'add' || body.type === 'invite') {
                await actions.createGroupRequest(rt, {
                    type: body.type,
                    fromUin,
                    groupId: requireUin(body.groupId, 'groupId'),
                    comment,
                });
            } else {
                throw badRequest('type 必须是 friend / add / invite');
            }

            return c.json(
                {
                    success: true,
                    request: toRequestDto(world, world.requests[world.requests.length - 1]!),
                },
                201,
            );
        }),
    );

    app.post(
        '/api/mock/requests/:flag/resolve',
        guard(async (c) => {
            const body = await jsonBody(c);
            const approve = optionalBoolean(body.approve, 'approve');

            if (approve === undefined) {
                throw badRequest('approve 必须是布尔值');
            }

            await actions.resolveRequestAsTester(rt, {
                flag: pathId(c, 'flag'),
                approve,
                reason: optionalString(body.reason, 'reason', 256),
            });
            return c.json({ success: true });
        }),
    );

    // ── Media ────────────────────────────────────────────────────────────────

    app.post(
        '/api/mock/media',
        guard(async (c) => {
            const declared = Number(c.req.header('content-length'));

            if (Number.isFinite(declared) && declared > MOCK_MEDIA_MAX_BYTES + 1024 * 1024) {
                throw new RouteError(413, `文件过大（上限 ${MOCK_MEDIA_MAX_BYTES} 字节）`);
            }

            let file: unknown;

            try {
                file = (await c.req.parseBody())['file'];
            } catch {
                throw badRequest('上传解析失败');
            }

            if (!(file instanceof File)) {
                throw badRequest('缺少文件字段 file');
            }

            if (file.size > MOCK_MEDIA_MAX_BYTES) {
                throw new RouteError(413, `文件过大（上限 ${MOCK_MEDIA_MAX_BYTES} 字节）`);
            }

            const bytes = new Uint8Array(await file.arrayBuffer());
            const media = await rt.uploadMedia(bytes, {
                fileName: file.name,
                mime: file.type || undefined,
            });
            return c.json({ success: true, media }, 201);
        }),
    );

    app.get(
        '/mock-media/:id',
        guard((c) => {
            const id = pathId(c, 'id');
            const record = world.mediaRecord(id);

            if (!record) {
                throw notFound('媒体不存在');
            }

            const bytes = rt.media.read(id);

            if (!bytes) {
                throw notFound('媒体文件已丢失');
            }

            const mime = record.mime || sniffMime(bytes, record.fileName);
            const inline = /^(image\/(png|jpeg|gif|webp|bmp)|audio\/|video\/)/.test(mime);
            return Promise.resolve(
                new Response(new Uint8Array(bytes), {
                    headers: {
                        'Content-Type': mime,
                        // Content-addressed: the id never maps to different bytes.
                        'Cache-Control': 'private, max-age=31536000, immutable',
                        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(record.fileName || id)}`,
                        'Content-Length': String(bytes.byteLength),
                    },
                }),
            );
        }),
    );

    app.get('/mock-avatar/:uin', (c) => {
        const raw = c.req.param('uin');

        if (!/^\d{5,10}$/.test(raw)) {
            return c.text('invalid uin', 400);
        }

        return c.body(identiconSvg(Number(raw)), 200, {
            'Content-Type': 'image/svg+xml; charset=utf-8',
            'Cache-Control': 'public, max-age=86400',
        });
    });

    // ── Faults ──────────────────────────────────────────────────────────────

    app.get(
        '/api/mock/faults',
        guard((c) => Promise.resolve(c.json({ rules: rt.faults.list() }))),
    );

    app.put(
        '/api/mock/faults',
        guard(async (c) => {
            rt.faults.upsert(await jsonBody(c));
            return c.json({ success: true, rules: rt.faults.list() });
        }),
    );

    app.put(
        '/api/mock/faults/:id',
        guard(async (c) => {
            const id = pathId(c, 'id');
            const current = rt.faults.get(id);

            if (!current) {
                throw notFound(`故障规则 ${id} 不存在`);
            }

            rt.faults.upsert({ ...ruleFields(current), ...(await jsonBody(c)) });
            return c.json({ success: true, rules: rt.faults.list() });
        }),
    );

    app.delete(
        '/api/mock/faults/:id',
        guard((c) => {
            if (!rt.faults.remove(pathId(c, 'id'))) {
                throw notFound('故障规则不存在');
            }

            return Promise.resolve(c.json({ success: true, rules: rt.faults.list() }));
        }),
    );

    app.post(
        '/api/mock/faults/:id/trigger',
        guard((c) => {
            rt.faults.trigger(pathId(c, 'id'));
            return Promise.resolve(c.json({ success: true, rules: rt.faults.list() }));
        }),
    );

    app.post(
        '/api/mock/faults/reset',
        guard((c) => {
            rt.faults.reset();
            return Promise.resolve(c.json({ success: true, rules: rt.faults.list() }));
        }),
    );

    // ── Stream ───────────────────────────────────────────────────────────────

    app.get('/api/mock/stream', (c) =>
        sse(c, (channel) => {
            const push = createFramePusher({
                desiredSize: channel.desiredSize,
                enqueue: channel.raw,
                encode: channel.encode,
            });

            channel.onClose(rt.subscribeFrames(push));
        }),
    );
}

/** The editable part of a rule; hit statistics are owned by the engine. */
function ruleFields(rule: MockFaultRule): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(rule).filter(([key]) => key !== 'hits' && key !== 'lastFiredAt'),
    );
}
