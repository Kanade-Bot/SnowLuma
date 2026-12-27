import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEventsPage } from '../src/components/pages/mock-events-page';
import { FaultFormDialog } from '../src/components/mock/events/fault-form-dialog';
import {
    COMMAND_LIKE_MESSAGE,
    CQ_LITERAL,
    EMOJI_MESSAGE,
    EMOJI_NICKNAME,
    longBoundaryText,
    pureAtSegments,
} from '../src/components/mock/events/boundary-cases';
import type {
    MockConversation,
    MockFaultRule,
    MockGroup,
    MockMember,
    MockRequest,
    MockStatus,
    MockUser,
    MockWorld,
} from '../src/lib/api/mock-types';
import type { MockDataSnapshot } from '../src/hooks/use-mock-data';

const BOT_UIN = 1234567890;

const harness = vi.hoisted(() => {
    const ok = <T,>(value: T) => vi.fn(async () => value);
    const snapshot = {
        world: null as unknown,
        statusInfo: null as unknown,
        conversations: [] as unknown[],
        faults: [] as unknown[],
        streamStatus: 'open',
        error: null as string | null,
    };
    const calls = {
        clicks: [] as Array<{ label: string; onClick: () => unknown }>,
        toggles: [] as Array<{ label: string; value: boolean; onChange: (next: boolean) => void }>,
        confirms: [] as Array<{
            title: string;
            open: boolean;
            destructive: boolean;
            onConfirm: () => unknown;
        }>,
    };

    return {
        snapshot,
        calls,
        store: {
            refreshWorld: vi.fn(async () => undefined),
            refreshConversations: vi.fn(async () => undefined),
            refreshAll: vi.fn(async () => undefined),
        },
        api: {
            mock: {
                resolveRequest: ok({ success: true }),
                createRequest: ok({ success: true, request: {} }),
                botOffline: ok({ success: true }),
                setSession: ok({ success: true, online: true, changed: true }),
                updateFault: ok({ success: true, rules: [] }),
                triggerFault: ok({ success: true, rules: [] }),
                removeFault: ok({ success: true, rules: [] }),
                resetFaults: ok({ success: true, rules: [] }),
                upsertFault: ok({ success: true, rules: [] }),
                sendMessage: ok({ success: true, entry: { onebotMessageId: -123456 } }),
                addUser: ok({ success: true, user: {} }),
                addMember: ok({ success: true, group: {} }),
            },
        },
        runAction: async (_options: unknown, action: () => unknown) => action(),
    };
});

vi.mock('@/components/mock/mock-shell', () => ({ useMockWorkspace: () => harness.store }));
vi.mock('@/hooks/use-mock-data', () => ({ useMockData: () => harness.snapshot }));
vi.mock('@/lib/api', () => ({ useApi: () => harness.api }));
vi.mock('@/contexts/ActionFeedbackContext', () => ({
    useActionFeedback: () => ({ runAction: harness.runAction }),
    actionErrorMessage: (error: unknown) =>
        error instanceof Error ? error.message : String(error),
}));
vi.mock('@/contexts/ThemeContext', () => ({
    useTheme: () => ({ appearance: { disableMotion: true } }),
}));
// Flash messages schedule a window timer, which the Node environment lacks.
vi.mock('@/hooks/use-flash-message', () => ({
    useFlashMessage: () => ({ msg: null, flash: vi.fn(), setMsg: vi.fn() }),
}));
// Handlers are recorded during the static render so a test can invoke them the
// way a click would; the real Modal needs a document, so it renders inline.
vi.mock('@/components/ui/button', () => ({
    Button: ({
        onClick,
        'aria-label': ariaLabel,
        children,
        ...rest
    }: {
        onClick?: () => unknown;
        'aria-label'?: string;
        children?: unknown;
    }) => {
        const text = Array.isArray(children)
            ? children.filter((child) => typeof child === 'string').join('')
            : typeof children === 'string'
              ? children
              : '';
        harness.calls.clicks.push({
            label: (ariaLabel ?? text).trim(),
            onClick: onClick ?? (() => undefined),
        });
        // `variant` and `size` are Button props, not DOM attributes.
        const dom: Record<string, unknown> = { ...rest };
        delete dom.variant;
        delete dom.size;

        return (
            <button {...dom} aria-label={ariaLabel} onClick={onClick}>
                {children as React.ReactNode}
            </button>
        );
    },
}));
vi.mock('@/components/ui/toggle-switch', () => ({
    ToggleSwitch: ({
        value,
        onChange,
        ariaLabel,
        disabled,
    }: {
        value: boolean;
        onChange: (next: boolean) => void;
        ariaLabel: string;
        disabled?: boolean;
    }) => {
        harness.calls.toggles.push({ label: ariaLabel, value, onChange });
        return (
            <button
                type="button"
                role="switch"
                aria-checked={value ? 'true' : 'false'}
                aria-label={ariaLabel}
                disabled={disabled}
            />
        );
    },
}));
vi.mock('@/components/confirm-dialog', () => ({
    ConfirmDialog: ({
        title,
        open,
        destructive,
        onConfirm,
    }: {
        title: string;
        open: boolean;
        destructive: boolean;
        onConfirm: () => unknown;
    }) => {
        harness.calls.confirms.push({ title, open, destructive, onConfirm });
        return null;
    },
}));
vi.mock('@/components/interior/modal', () => ({
    Modal: ({
        title,
        description,
        children,
        footer,
    }: {
        title: unknown;
        description?: unknown;
        children?: unknown;
        footer?: unknown;
    }) => (
        <section>
            <h2>{title as string}</h2>
            {description ? <p>{description as string}</p> : null}
            <div>{children as React.ReactNode}</div>
            <footer>{footer as React.ReactNode}</footer>
        </section>
    ),
}));

function user(uin: number, nickname: string, extra: Partial<MockUser> = {}): MockUser {
    return {
        uin,
        nickname,
        remark: '',
        sex: 'unknown',
        age: 0,
        sign: '',
        level: 1,
        isFriend: false,
        isBot: uin === BOT_UIN,
        ...extra,
    };
}

function member(
    uin: number,
    role: MockMember['role'],
    extra: Partial<MockMember> = {},
): MockMember {
    return {
        uin,
        nickname: '',
        role,
        card: '',
        title: '',
        joinTime: 1767225600,
        shutUpUntil: 0,
        muted: false,
        isBot: uin === BOT_UIN,
        ...extra,
    };
}

function group(
    groupId: number,
    name: string,
    ownerUin: number,
    members: MockMember[],
    extra: Partial<MockGroup> = {},
): MockGroup {
    return {
        groupId,
        name,
        ownerUin,
        announcement: '',
        description: '',
        remark: '',
        allMutedUntil: 0,
        allMuted: false,
        createTime: 1767225600,
        memberMax: 200,
        members,
        ...extra,
    };
}

function request(extra: Partial<MockRequest> = {}): MockRequest {
    return {
        flag: 'mock-req-1',
        onebotFlag: 'mock-req-1',
        sequence: 1,
        type: 'friend',
        fromUin: 20004,
        fromNickname: '大橘为重',
        comment: '',
        status: 'pending',
        time: 1767225600,
        ...extra,
    };
}

function conversation(extra: Partial<MockConversation>): MockConversation {
    return {
        key: 'g_30001',
        kind: 'group',
        groupId: 30001,
        title: '摸鱼研究所',
        avatarUin: 30001,
        lastN: 1,
        lastTime: 1767225600,
        lastPreview: '大家下午好',
        messageCount: 1,
        unread: 0,
        ...extra,
    };
}

const FIRED_AT = new Date(2026, 11, 27, 9, 5, 7).getTime() / 1000;

const FAULTS: MockFaultRule[] = [
    {
        id: 'send-fail-once',
        name: '下一次发送失败',
        enabled: false,
        method: 'message.send*',
        effect: { type: 'error', message: '发送失败（mock 注入）' },
        remaining: 1,
        hits: 0,
    },
    {
        id: 'send-delay-2s',
        name: '所有发送延迟 2 秒',
        enabled: true,
        method: 'message.send*',
        effect: { type: 'delay', ms: 2000 },
        hits: 4,
        lastFiredAt: FIRED_AT,
    },
    {
        id: 'send-fail-30',
        name: '30% 概率发送失败',
        enabled: true,
        method: 'message.send*',
        effect: {
            type: 'probability',
            probability: 0.3,
            effect: { type: 'error', message: '发送失败（mock 注入的随机故障）' },
        },
        hits: 2,
    },
    {
        id: 'rule-1',
        name: '群管理全部失败',
        enabled: false,
        method: 'groupAdmin.*',
        scope: { kind: 'group', groupId: 30001 },
        effect: { type: 'error', message: '权限不足' },
        remaining: 0,
        hits: 1,
    },
];

function seedWorld(users?: MockUser[], groups?: MockGroup[], requests?: MockRequest[]): MockWorld {
    return {
        version: 3,
        botUin: BOT_UIN,
        online: true,
        users: users ?? [
            user(BOT_UIN, 'MockBot'),
            user(20001, '夜雨声烦', { isFriend: true }),
            user(20002, '青衫客', { isFriend: true }),
            user(20004, '大橘为重'),
        ],
        groups: groups ?? [
            group(30001, '摸鱼研究所', 20001, [
                member(20001, 'owner', { nickname: '夜雨声烦' }),
                member(BOT_UIN, 'member'),
                member(20004, 'member', { nickname: '大橘为重' }),
            ]),
        ],
        requests: requests ?? [
            request(),
            request({
                flag: 'mock-req-0',
                onebotFlag: 'mock-req-0',
                sequence: 0,
                fromUin: 20002,
                fromNickname: '青衫客',
                status: 'approved',
                resolvedBy: 'bot',
                time: 1767225500,
            }),
        ],
    };
}

function seedStatus(online = true): MockStatus {
    return {
        mode: 'mock',
        bot: { uin: BOT_UIN, nickname: 'MockBot' },
        online,
        mediaBase: '',
        worldVersion: 3,
        counts: { users: 4, friends: 2, groups: 1, messages: 1, pendingRequests: 1 },
        activeFaults: 2,
    };
}

function render(
    input: {
        world?: MockWorld | null;
        conversations?: MockConversation[];
        faults?: MockFaultRule[];
        online?: boolean;
        streamStatus?: MockDataSnapshot['streamStatus'];
        error?: string | null;
    } = {},
): string {
    harness.snapshot.world = input.world === undefined ? seedWorld() : input.world;
    harness.snapshot.statusInfo = seedStatus(input.online ?? true);
    harness.snapshot.conversations = input.conversations ?? [conversation({})];
    harness.snapshot.faults = input.faults ?? FAULTS;
    harness.snapshot.streamStatus = input.streamStatus ?? 'open';
    harness.snapshot.error = input.error ?? null;
    return renderToStaticMarkup(<MockEventsPage />);
}

/** Invokes the handler of the last (default) or first button rendered with this label. */
function click(label: string, which: 'first' | 'last' = 'last'): void {
    const hits = harness.calls.clicks.filter((entry) => entry.label === label);
    const hit = which === 'first' ? hits[0] : hits.at(-1);

    if (!hit) {
        throw new Error(
            `no button captured for ${label}; have: ${harness.calls.clicks.map((entry) => entry.label).join(' | ')}`,
        );
    }

    hit.onClick();
}

function toggle(label: string, next: boolean): void {
    const hit = harness.calls.toggles.filter((entry) => entry.label === label).at(-1);

    if (!hit) {
        throw new Error(`no switch captured for ${label}`);
    }

    hit.onChange(next);
}

function confirmation(title: string) {
    const hit = harness.calls.confirms.filter((entry) => entry.title === title).at(-1);

    if (!hit) {
        throw new Error(`no confirmation captured for ${title}`);
    }

    return hit;
}

function cardOf(markup: string, id: string): string {
    const start = markup.indexOf(`data-fault-id="${id}"`);
    const next = markup.indexOf('data-fault-id="', start + 10);
    return markup.slice(start, next < 0 ? undefined : next);
}

/**
 * Text nodes only, one per line: attributes may carry deliberate spaces
 * (e.g. `编辑 夜雨声烦`) and adjacent elements must not be glued together.
 */
function textNodes(markup: string): string {
    return markup
        .replace(/<[^>]+>/g, '\n')
        .replaceAll('&amp;', '&')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&#x27;', "'");
}

const CJK = String.raw`[\p{Script=Han}\u3000-\u303f\uff00-\uffef]`;
const STRAY_SPACE = new RegExp(`${CJK} ${CJK}`, 'u');

describe('MockEventsPage: rendering', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        harness.calls.clicks.length = 0;
        harness.calls.toggles.length = 0;
        harness.calls.confirms.length = 0;
    });

    it('shows the skeleton while the world loads and an error with a retry when it fails', () => {
        const loading = render({ world: null });

        expect(loading).toContain('aria-busy="true"');
        expect(loading).not.toContain('data-fault-id');

        const failed = render({ world: null, error: '网络错误' });

        expect(failed).toContain('加载 mock 世界失败：网络错误');
        expect(failed).toContain('重试');
    });

    it('explains where faults are injected and counts the active rules', () => {
        const markup = render();

        expect(markup).toContain(
            '故障注入在 OneBot 之下的 Api 层生效：错误会走 OneBot 原有的错误处理路径，bot 看到的与真实协议故障一致。',
        );
        expect(markup).toContain('2 条生效中');
        expect(markup).toContain('恢复预设');
        expect(markup).toContain('新建规则');
    });

    it('summarises each preset by its effect kind and remaining count', () => {
        const markup = render();
        const once = cardOf(markup, 'send-fail-once');
        const delay = cardOf(markup, 'send-delay-2s');
        const random = cardOf(markup, 'send-fail-30');

        expect(once).toContain('预设');
        expect(once).toContain('data-fault-enabled="false"');
        expect(once).toContain('已停用');
        expect(once).toContain('message.send*');
        expect(once).toContain('全部会话');
        expect(once).toContain('错误：发送失败（mock 注入）');
        expect(once).toContain('剩余 1 次');
        expect(once).toContain('已命中 0 次');
        expect(once).toContain('最近触发 —');

        expect(delay).toContain('data-fault-enabled="true"');
        expect(delay).toContain('延迟：2000 ms');
        expect(delay).toContain('不限');
        expect(delay).toContain('已命中 4 次');
        expect(delay).toContain('2026-12-27 09:05:07');

        expect(random).toContain('概率 0.3 错误：发送失败（mock 注入的随机故障）');
        expect(random).toContain('不限');
    });

    it('shows a custom rule with its scope and an exhausted count', () => {
        const custom = cardOf(render(), 'rule-1');

        expect(custom).toContain('自定义');
        expect(custom).toContain('groupAdmin.*');
        expect(custom).toContain('群 30001');
        expect(custom).toContain('错误：权限不足');
        expect(custom).toContain('剩余 0 次（不再触发）');
    });

    it('only custom rules can be deleted, and each one owns a destructive confirmation', () => {
        render();

        expect(harness.calls.clicks.some((entry) => entry.label === '删除 群管理全部失败')).toBe(
            true,
        );
        expect(harness.calls.clicks.some((entry) => entry.label === '删除 下一次发送失败')).toBe(
            false,
        );
        expect(
            harness.calls.clicks.filter((entry) => entry.label.startsWith('立即触发一次')).length,
        ).toBe(4);

        const deleteDialogs = harness.calls.confirms.filter(
            (entry) => entry.title === '删除故障规则',
        );

        expect(deleteDialogs).toHaveLength(1);
        expect(deleteDialogs[0]).toMatchObject({ open: false, destructive: true });
        expect(confirmation('恢复预设故障规则')).toMatchObject({ open: false, destructive: true });
    });

    it('describes the lifecycle controls and reflects the session state', () => {
        const markup = render();

        expect(markup).toContain('aria-label="OneBot 会话"');
        expect(markup).toContain('aria-checked="true"');
        expect(markup).toContain('在线：适配器正在服务，bot 保持连接');
        expect(markup).toContain('关闭会话相当于 QQ 进程消失');
        expect(markup).toContain('模拟被强制下线 (bot_offline)');
        expect(markup).toContain('value="MOCK_FORCE_OFFLINE"');
        expect(markup).toContain('value="mock：账号被强制下线"');
        expect(markup).toContain('只向 bot 推送 bot_offline 事件，OneBot 服务本身继续运行');

        const offline = render({ online: false });

        expect(offline).toContain('aria-checked="false"');
        expect(offline).toContain('已断开：适配器关闭，所有 bot 连接被断开');
    });

    it('offers the request composer and lists every request with its outcome', () => {
        const markup = render({
            world: seedWorld(undefined, undefined, [
                request(),
                request({
                    flag: 'mock-req-7',
                    onebotFlag: 'slreq:1:7:30001:2:0',
                    sequence: 7,
                    type: 'group_invite',
                    fromUin: 20001,
                    fromNickname: '夜雨声烦',
                    groupId: 30001,
                    groupName: '摸鱼研究所',
                    status: 'rejected',
                    resolvedBy: 'tester',
                    reason: '稍后再说',
                }),
                request({
                    flag: 'mock-req-0',
                    onebotFlag: 'mock-req-0',
                    sequence: 0,
                    fromUin: 20002,
                    fromNickname: '青衫客',
                    status: 'approved',
                    resolvedBy: 'bot',
                    time: 1767225500,
                }),
            ]),
        });

        expect(markup).toContain('好友申请');
        expect(markup).toContain('邀请 bot 入群');
        expect(markup).toContain('入群申请');
        expect(markup).toContain('请求处理结果一览');
        expect(markup).toContain('data-request-status="pending"');
        expect(markup).toContain('data-request-resolved-by="bot"');
        expect(markup).toContain('由 bot 处理');
        expect(markup).toContain('data-request-resolved-by="tester"');
        expect(markup).toContain('原因：稍后再说');
        expect(markup).toContain('slreq:1:7:30001:2:0');
        expect(markup.indexOf('data-request-status="pending"')).toBeLessThan(
            markup.indexOf('data-request-status="approved"'),
        );
        expect(markup).not.toContain('没有非好友的用户');
    });

    it('explains an empty composer instead of showing a blank picker', () => {
        const markup = render({
            world: seedWorld([
                user(BOT_UIN, 'MockBot'),
                user(20001, '夜雨声烦', { isFriend: true }),
            ]),
        });

        expect(markup).toContain('没有非好友的用户');
    });

    it('offers the six boundary buttons for the first conversation, spoken by the group owner', () => {
        const markup = render();
        const authorAt = markup.indexOf('aria-label="选择发言者"');
        const author = markup.slice(authorAt, markup.indexOf('</button>', authorAt));
        const targetAt = markup.indexOf('aria-label="选择目标会话"');
        const target = markup.slice(targetAt, markup.indexOf('</button>', targetAt));

        for (const id of ['long', 'at', 'space', 'emoji', 'cq', 'command']) {
            expect(markup).toContain(`data-boundary-case="${id}"`);
        }

        expect(markup.match(/aria-label="发送边界用例：[^"]+"/g)).toHaveLength(6);
        expect(target).toContain('摸鱼研究所');
        expect(target).toContain('群 30001');
        expect(author).toContain('夜雨声烦');
        expect(author).toContain('20001');
    });

    it('disables the boundary buttons and says why when there is no conversation', () => {
        const markup = render({ conversations: [] });

        expect(markup).toContain('还没有可用的会话');
        expect(markup).toContain('data-boundary-case="long" disabled=""');
    });

    it('renders Chinese copy without stray line-wrap spaces', () => {
        const text = textNodes(
            render({
                conversations: [
                    conversation({}),
                    conversation({
                        key: 'u_20001',
                        kind: 'private',
                        peerUin: 20001,
                        title: '夜雨声烦',
                    }),
                ],
            }),
        );
        const stray = text.match(new RegExp(`.{0,8}${STRAY_SPACE.source}.{0,8}`, 'u'));

        expect(stray?.[0] ?? '').toBe('');
    });
});

describe('MockEventsPage: fault controls', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        harness.calls.clicks.length = 0;
        harness.calls.toggles.length = 0;
        harness.calls.confirms.length = 0;
    });

    it('enabling a rule updates it and trusts the live stream for the result', async () => {
        render();
        toggle('启用 下一次发送失败', true);

        await vi.waitFor(() => {
            expect(harness.api.mock.updateFault).toHaveBeenCalledWith('send-fail-once', {
                enabled: true,
            });
        });
        expect(harness.store.refreshAll).not.toHaveBeenCalled();
    });

    it('disabling a rule works the same way', async () => {
        render();
        toggle('启用 所有发送延迟 2 秒', false);

        await vi.waitFor(() => {
            expect(harness.api.mock.updateFault).toHaveBeenCalledWith('send-delay-2s', {
                enabled: false,
            });
        });
    });

    it('re-reads everything when the live stream is down', async () => {
        render({ streamStatus: 'closed' });
        toggle('启用 下一次发送失败', true);

        await vi.waitFor(() => {
            expect(harness.store.refreshAll).toHaveBeenCalledOnce();
        });
    });

    it('"立即触发一次" triggers the rule it sits on', async () => {
        render();
        click('立即触发一次', 'first');

        await vi.waitFor(() => {
            expect(harness.api.mock.triggerFault).toHaveBeenCalledOnce();
        });
        expect(harness.api.mock.triggerFault).toHaveBeenCalledWith('send-fail-once');
    });

    it('confirming a deletion removes that custom rule', async () => {
        render();
        const dialog = confirmation('删除故障规则');

        expect(harness.api.mock.removeFault).not.toHaveBeenCalled();
        await dialog.onConfirm();

        expect(harness.api.mock.removeFault).toHaveBeenCalledWith('rule-1');
    });

    it('confirming "恢复预设" resets the rules', async () => {
        render();

        await confirmation('恢复预设故障规则').onConfirm();

        expect(harness.api.mock.resetFaults).toHaveBeenCalledOnce();
    });
});

describe('MockEventsPage: requests and lifecycle', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        harness.calls.clicks.length = 0;
        harness.calls.toggles.length = 0;
        harness.calls.confirms.length = 0;
    });

    it('approving resolves the request as the tester and refreshes the world', async () => {
        render();
        click('通过');

        // The world refresh follows the call; waiting for it means the whole handler has run.
        await vi.waitFor(() => {
            expect(harness.store.refreshWorld).toHaveBeenCalledOnce();
        });
        expect(harness.api.mock.resolveRequest).toHaveBeenCalledWith('mock-req-1', {
            approve: true,
        });
    });

    it('rejecting asks for a reason first and then rejects without one', async () => {
        render();
        click('拒绝');
        expect(harness.api.mock.resolveRequest).not.toHaveBeenCalled();

        click('确认拒绝');

        await vi.waitFor(() => {
            expect(harness.api.mock.resolveRequest).toHaveBeenCalledWith('mock-req-1', {
                approve: false,
            });
        });
    });

    it('turning the session on calls setSession({ online: true })', async () => {
        render({ online: false });
        toggle('OneBot 会话', true);

        await vi.waitFor(() => {
            expect(harness.api.mock.setSession).toHaveBeenCalledWith({ online: true });
        });
    });

    it('turning the session off goes through a destructive confirmation first', async () => {
        render();
        const dialog = confirmation('断开 OneBot 会话');

        expect(dialog).toMatchObject({ open: false, destructive: true });
        expect(harness.api.mock.setSession).not.toHaveBeenCalled();

        await dialog.onConfirm();

        expect(harness.api.mock.setSession).toHaveBeenCalledWith({ online: false });
        expect(harness.store.refreshWorld).toHaveBeenCalled();
    });

    it('pushing bot_offline sends the tag and message shown in the form', async () => {
        render();
        click('模拟被强制下线 (bot_offline)');

        await vi.waitFor(() => {
            expect(harness.api.mock.botOffline).toHaveBeenCalledWith({
                tag: 'MOCK_FORCE_OFFLINE',
                message: 'mock：账号被强制下线',
            });
        });
    });

    it('starting a friend request sends it as the first non-friend user', async () => {
        render();
        click('发起好友申请');

        await vi.waitFor(() => {
            expect(harness.store.refreshWorld).toHaveBeenCalledOnce();
        });
        expect(harness.api.mock.createRequest).toHaveBeenCalledWith({
            type: 'friend',
            fromUin: 20004,
            comment: '',
        });
    });
});

describe('MockEventsPage: boundary cases', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        harness.calls.clicks.length = 0;
        harness.calls.toggles.length = 0;
        harness.calls.confirms.length = 0;
    });

    it.each([
        ['超长文本', { authorUin: 20001, content: longBoundaryText() }],
        ['纯 @', { authorUin: 20001, content: pureAtSegments(BOT_UIN) }],
        ['空格消息', { authorUin: 20001, content: ' ', autoEscape: true }],
        ['CQ 码字面量', { authorUin: 20001, content: CQ_LITERAL, autoEscape: true }],
        ['像 bot 命令的普通消息', { authorUin: 20001, content: COMMAND_LIKE_MESSAGE }],
    ] as const)(
        '"%s" sends the expected message to the first conversation',
        async (label, input) => {
            render();
            click(`发送边界用例：${label}`);

            // The conversation refresh is the last step of a send; waiting for it means the rest is done.
            await vi.waitFor(() => {
                expect(harness.store.refreshConversations).toHaveBeenCalledOnce();
            });
            expect(harness.api.mock.sendMessage).toHaveBeenCalledWith('g_30001', input);
            expect(harness.api.mock.addUser).not.toHaveBeenCalled();
            expect(harness.api.mock.addMember).not.toHaveBeenCalled();
            expect(harness.store.refreshWorld).toHaveBeenCalledOnce();
        },
    );

    it('"昵称含 emoji 的用户发言" creates the user, adds them to the group, then speaks as them', async () => {
        render();
        click('发送边界用例：昵称含 emoji 的用户发言');

        await vi.waitFor(() => {
            expect(harness.store.refreshConversations).toHaveBeenCalledOnce();
        });
        expect(harness.api.mock.sendMessage).toHaveBeenCalledWith('g_30001', {
            authorUin: 21000,
            content: EMOJI_MESSAGE,
        });
        expect(harness.api.mock.addUser).toHaveBeenCalledWith({
            uin: 21000,
            nickname: EMOJI_NICKNAME,
        });
        expect(harness.api.mock.addMember).toHaveBeenCalledWith(30001, {
            uin: 21000,
            joinType: 'approve',
        });

        const first = (fn: { mock: { invocationCallOrder: number[] } }) =>
            fn.mock.invocationCallOrder[0]!;
        expect(first(harness.api.mock.addUser)).toBeLessThan(first(harness.api.mock.addMember));
        expect(first(harness.api.mock.addMember)).toBeLessThan(first(harness.api.mock.sendMessage));
    });

    it('"昵称含 emoji 的用户发言" reuses a member that already has an emoji nickname', async () => {
        render({
            world: seedWorld(
                [
                    user(BOT_UIN, 'MockBot'),
                    user(20001, '夜雨声烦', { isFriend: true }),
                    user(20004, '🐱 大橘为重'),
                ],
                [
                    group(30001, '摸鱼研究所', 20001, [
                        member(20001, 'owner', { nickname: '夜雨声烦' }),
                        member(BOT_UIN, 'member'),
                        member(20004, 'member', { nickname: '🐱 大橘为重' }),
                    ]),
                ],
            ),
        });
        click('发送边界用例：昵称含 emoji 的用户发言');

        await vi.waitFor(() => {
            expect(harness.store.refreshConversations).toHaveBeenCalledOnce();
        });
        expect(harness.api.mock.sendMessage).toHaveBeenCalledWith('g_30001', {
            authorUin: 20004,
            content: EMOJI_MESSAGE,
        });
        expect(harness.api.mock.addUser).not.toHaveBeenCalled();
        expect(harness.api.mock.addMember).not.toHaveBeenCalled();
    });

    it('speaks as the peer in a private conversation and never adds them to a group', async () => {
        render({
            conversations: [
                conversation({
                    key: 'u_20001',
                    kind: 'private',
                    groupId: undefined,
                    peerUin: 20001,
                    title: '夜雨声烦',
                }),
            ],
        });
        click('发送边界用例：昵称含 emoji 的用户发言');

        await vi.waitFor(() => {
            expect(harness.store.refreshConversations).toHaveBeenCalledOnce();
        });
        expect(harness.api.mock.sendMessage).toHaveBeenCalledWith('u_20001', {
            authorUin: 21000,
            content: EMOJI_MESSAGE,
        });
        expect(harness.api.mock.addUser).toHaveBeenCalledOnce();
        expect(harness.api.mock.addMember).not.toHaveBeenCalled();
    });

    it('sends nothing when no conversation is available', async () => {
        render({ conversations: [] });
        click('发送边界用例：超长文本');

        await Promise.resolve();
        expect(harness.api.mock.sendMessage).not.toHaveBeenCalled();
    });
});

describe('FaultFormDialog', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        harness.calls.clicks.length = 0;
        harness.calls.toggles.length = 0;
        harness.calls.confirms.length = 0;
    });

    it('refuses to submit a new rule that has no error text', () => {
        const onSubmit = vi.fn(() => new Promise<void>(() => undefined));
        renderToStaticMarkup(
            <FaultFormDialog
                rule={null}
                faults={FAULTS}
                world={seedWorld()}
                onClose={() => undefined}
                onSubmit={onSubmit}
            />,
        );

        // The id is generated free of the existing rules and locked only when editing.
        expect(harness.calls.clicks.map((entry) => entry.label)).toContain('添加规则');
        click('添加规则');

        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('submits an edited rule as the payload the builder produces', async () => {
        const onSubmit = vi.fn(async () => undefined);
        renderToStaticMarkup(
            <FaultFormDialog
                rule={FAULTS[3]!}
                faults={FAULTS}
                world={seedWorld()}
                onClose={() => undefined}
                onSubmit={onSubmit}
            />,
        );

        click('保存');

        // Hit statistics belong to the engine and never travel back in the payload.
        const { hits, ...payload } = FAULTS[3]!;
        expect(hits).toBe(1);
        await vi.waitFor(() => {
            expect(onSubmit).toHaveBeenCalledWith(payload);
        });
    });
});
