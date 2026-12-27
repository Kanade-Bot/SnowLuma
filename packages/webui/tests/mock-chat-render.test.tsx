import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    MockConversation,
    MockFaultRule,
    MockGroup,
    MockMessage,
    MockUser,
    MockWorld,
} from '../src/lib/api/mock-types';
import type { MockDataSnapshot } from '../src/hooks/use-mock-data';
import { atNameResolver } from '../src/components/mock/chat/conversation';
import { MessageRow, SystemLine } from '../src/components/mock/chat/message-row';
import { ConversationList } from '../src/components/mock/chat/conversation-list';
import { ComposerArea } from '../src/components/mock/chat/composer-area';
import { FaultPanel, RemoveFaultDialog } from '../src/components/mock/chat/fault-panel';
import { GroupPanel } from '../src/components/mock/chat/group-panel';
import { PrivatePanel } from '../src/components/mock/chat/private-panel';
import { MockChatView } from '../src/components/mock/chat/mock-chat-view';
import { MockChatPage } from '../src/components/pages/mock-chat-page';

const BOT = 1234567890;

const state = vi.hoisted(() => ({
    data: null as unknown,
    store: { openConversation: vi.fn(), loadOlder: vi.fn() },
    api: {
        mock: {
            removeFault: vi.fn(async () => ({ success: true, rules: [] })),
        },
        config: { get: vi.fn() },
    },
    runAction: vi.fn(async () => {
        throw new Error('not stubbed');
    }),
    wide: true,
    medium: true,
    search: {} as { conversation?: string; highlight?: number },
    navigate: vi.fn(),
    // The last props an inline-rendered Modal received, for driving a dialog's footer buttons.
    modalProps: null as null | Record<string, unknown>,
}));

vi.mock('@/components/mock/mock-shell', () => ({ useMockWorkspace: () => state.store }));
vi.mock('@/hooks/use-mock-data', () => ({ useMockData: () => state.data }));
vi.mock('@/hooks/use-media-query', () => ({
    useMediaQuery: (query: string) => (query.includes('1024') ? state.wide : state.medium),
}));
vi.mock('@/contexts/ThemeContext', () => ({
    useTheme: () => ({ appearance: { disableMotion: false, reduceMotion: false } }),
}));
vi.mock('@/lib/api', () => ({ useApi: () => state.api }));
vi.mock('@/contexts/ActionFeedbackContext', () => ({
    useActionFeedback: () => ({ runAction: state.runAction }),
    actionErrorMessage: (error: unknown) =>
        error instanceof Error ? error.message : String(error),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => state.navigate }));
vi.mock('@/router', () => ({ mockChatRoute: { useSearch: () => state.search } }));
// The real Modal portals into `document.body` from an effect, so it never renders on the
// server. Rendering it inline lets the tests read an open dialog and press its footer buttons.
vi.mock('@/components/interior/modal', async () => {
    const { createElement } = await import('react');
    return {
        Modal: (props: {
            open: boolean;
            title: unknown;
            description?: unknown;
            children?: unknown;
            footer?: unknown;
        }) => {
            state.modalProps = props;

            if (!props.open) {
                return null;
            }

            return createElement(
                'div',
                { role: 'dialog' },
                createElement('h2', null, props.title as string),
                props.description ?? null,
                props.children ?? null,
                props.footer ?? null,
            );
        },
    };
});

/** Finds an element in an unrendered React tree whose text child is `text`, with its onClick. */
function elementWithText(node: unknown, text: string): { props: { onClick: () => void } } | null {
    if (node === null || node === undefined || typeof node !== 'object') {
        return null;
    }

    if (Array.isArray(node)) {
        for (const child of node) {
            const hit = elementWithText(child, text);

            if (hit) {
                return hit;
            }
        }

        return null;
    }

    const element = node as { props?: { children?: unknown; onClick?: () => void } };

    if (element.props?.children === text && element.props.onClick) {
        return element as { props: { onClick: () => void } };
    }

    return element.props ? elementWithText(element.props.children, text) : null;
}

const user = (uin: number, nickname: string, extra: Partial<MockUser> = {}): MockUser => ({
    uin,
    nickname,
    remark: '',
    sex: 'unknown',
    age: 0,
    sign: '',
    level: 1,
    isFriend: false,
    isBot: uin === BOT,
    ...extra,
});

const NICKNAMES: Record<number, string> = {
    [BOT]: 'MockBot',
    20001: '张三',
    20002: '李四',
    20004: '夜雨声烦',
    20006: '路人甲',
};

const member = (
    uin: number,
    role: MockGroup['members'][number]['role'],
    extra: Partial<MockGroup['members'][number]> = {},
) => ({
    uin,
    nickname: NICKNAMES[uin] ?? `用户${uin}`,
    role,
    card: '',
    title: '',
    joinTime: 0,
    shutUpUntil: 0,
    muted: false,
    isBot: uin === BOT,
    ...extra,
});

const world: MockWorld = {
    version: 1,
    botUin: BOT,
    online: true,
    users: [
        user(BOT, 'MockBot'),
        user(20001, '张三', { isFriend: true, sign: '你好', level: 32 }),
        user(20002, '李四', { isFriend: true }),
        user(20004, '夜雨声烦', { isFriend: true }),
        user(20006, '路人甲'),
    ],
    groups: [
        {
            groupId: 30001,
            name: '测试群',
            ownerUin: 20001,
            announcement: '欢迎',
            description: '',
            remark: '',
            allMutedUntil: 0,
            allMuted: false,
            createTime: 0,
            memberMax: 500,
            members: [
                member(20001, 'owner', { card: '群主张三', title: '群主' }),
                member(20002, 'admin', { muted: true, shutUpUntil: 4294967295 }),
                member(20003, 'member'),
                member(20004, 'member'),
                member(BOT, 'member'),
            ],
        },
        {
            groupId: 30003,
            name: '没有 bot 的群',
            ownerUin: 20001,
            announcement: '',
            description: '',
            remark: '',
            allMutedUntil: 0,
            allMuted: false,
            createTime: 0,
            memberMax: 500,
            members: [member(20001, 'owner'), member(20006, 'member')],
        },
    ],
    requests: [],
};

const conversations: MockConversation[] = [
    {
        key: 'g_30001',
        kind: 'group',
        groupId: 30001,
        title: '测试群',
        avatarUin: 30001,
        lastN: 3,
        lastTime: Math.floor(Date.now() / 1000) - 30,
        lastPreview: 'hello',
        messageCount: 2,
        unread: 3,
    },
    {
        key: 'g_30003',
        kind: 'group',
        groupId: 30003,
        title: '没有 bot 的群',
        avatarUin: 30003,
        lastN: 2,
        lastTime: 0,
        lastPreview: '暂无消息',
        messageCount: 0,
        unread: 0,
    },
    {
        key: 'u_20001',
        kind: 'private',
        peerUin: 20001,
        title: '张三',
        avatarUin: 20001,
        lastN: 1,
        lastTime: 0,
        lastPreview: '暂无消息',
        messageCount: 0,
        unread: 0,
    },
];

const faults: MockFaultRule[] = [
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
        hits: 2,
    },
    {
        id: 'send-fail-30',
        name: '30% 概率发送失败',
        enabled: false,
        method: 'message.send*',
        effect: { type: 'probability', probability: 0.3, effect: { type: 'error', message: 'x' } },
        hits: 0,
    },
];

const message = (overrides: Partial<MockMessage> = {}): MockMessage => ({
    kind: 'message',
    id: 'm1',
    n: 1,
    scope: 'group',
    conversationKey: 'g_30001',
    groupId: 30001,
    authorUin: 20001,
    author: { nickname: '张三', card: '群主张三', role: 'owner' },
    isBot: false,
    time: 1_700_000_000,
    msgSeq: 7,
    msgId: 42,
    onebotMessageId: -123456,
    elements: [{ type: 'text', text: 'hello' }],
    recalled: false,
    reactions: [],
    essence: false,
    ...overrides,
});

const snapshot = (entries: MockMessage[] = []): MockDataSnapshot => ({
    statusInfo: {
        mode: 'mock',
        bot: { uin: BOT, nickname: 'MockBot' },
        online: true,
        mediaBase: 'http://127.0.0.1:5099',
        worldVersion: 1,
        counts: { users: 4, friends: 2, groups: 2, messages: entries.length, pendingRequests: 0 },
        activeFaults: 1,
    },
    world,
    conversations,
    faults,
    entries: new Map(entries.length ? [['g_30001', entries]] : []),
    hasMore: new Set(),
    loading: new Set(),
    loadErrors: new Map(),
    streamStatus: 'open',
    error: null,
    version: 1,
});

beforeEach(() => {
    state.data = snapshot();
    state.wide = true;
    state.medium = true;
    state.search = {};
    state.modalProps = null;
    state.api.mock.removeFault.mockClear();
});

function renderRow(
    overrides: Partial<MockMessage> = {},
    extra: Partial<React.ComponentProps<typeof MessageRow>> = {},
) {
    return renderToStaticMarkup(
        <ul>
            <MessageRow
                entry={message(overrides)}
                mention={false}
                flash={false}
                reduceMotion={false}
                expanded={false}
                reacted={new Set()}
                operatorName={null}
                mediaBase={undefined}
                renderQuote={() => null}
                onToggleExpanded={() => undefined}
                onContextMenu={() => undefined}
                onOpenMenu={() => undefined}
                onToggleReaction={() => undefined}
                onPickReaction={() => undefined}
                onReloadTruncated={() => undefined}
                {...extra}
            />
        </ul>,
    );
}

describe('message row rendering', () => {
    it('shows a virtual user on the left with card name and role', () => {
        const html = renderRow();

        expect(html).toContain('data-side="user"');
        expect(html).toContain('群主张三');
        expect(html).toContain('群主');
        expect(html).toContain('hello');
        expect(html).toContain('/mock-avatar/20001');
        expect(html).not.toContain('data-mention=');
    });

    it('shows the bot on the right with the accent bubble', () => {
        const html = renderRow({
            isBot: true,
            authorUin: BOT,
            author: { nickname: 'MockBot', card: '', role: 'member' },
        });

        expect(html).toContain('data-side="bot"');
        expect(html).toContain('bg-primary/10');
        expect(html).toContain('>bot<');
        expect(html).not.toContain('/mock-avatar/1234567890');
    });

    it('marks a message that @-mentions the bot when the highlight is on', () => {
        const html = renderRow(
            {
                elements: [
                    { type: 'at', targetUin: BOT, uid: 'u', text: '@MockBot ' },
                    { type: 'text', text: ' 在吗' },
                ],
            },
            { mention: true },
        );

        expect(html).toContain('data-mention="true"');
        expect(html).toContain('@MockBot');
    });

    it('names an at element that carries only a uin, falling back to the number', () => {
        // A bot-sent `at` segment has no text; the name comes from the world.
        const elements = [{ type: 'at', targetUin: 20004 }];
        const named = renderRow({ elements }, { resolveName: atNameResolver(world, 30001) });

        expect(named).toContain('@夜雨声烦');
        expect(named).not.toContain('@20004');
        expect(renderRow({ elements })).toContain('@20004');
    });

    it('renders a recalled message with the operator and without its body', () => {
        const html = renderRow({ recalled: true, recalledBy: 20002 }, { operatorName: '李四' });

        expect(html).toContain('data-recalled="true"');
        expect(html).toContain('已撤回');
        expect(html).toContain('（李四）');
        expect(html).not.toContain('>hello<');
    });

    it('labels unsupported elements instead of dropping them', () => {
        const html = renderRow({
            elements: [
                { type: 'text', text: 'a' },
                { type: 'inline_keyboard', rows: [{ buttons: [] }] },
            ],
        });

        expect(html).toContain('未支持元素：inline_keyboard');
        expect(html).toContain('title="元素类型：inline_keyboard"');
        expect(html).toContain('>a<');
    });

    it('marks media whose file is missing on the server', () => {
        const html = renderRow({
            elements: [{ type: 'image', imageUrl: 'mock://media/abc', subType: 0 }],
            missingMedia: [0],
        });

        expect(html).toContain('图片文件已丢失');
        expect(html).not.toContain('src="/mock-media/abc"');
    });

    it('offers a reload for a truncated stream frame', () => {
        const html = renderRow({ truncated: true });

        expect(html).toContain('占位元素');
        expect(html).toContain('重新加载完整消息');
    });

    it('expands to the raw elements and the meta lines', () => {
        const html = renderRow({ ntMsgSeq: 9, clientSeq: 11 }, { expanded: true });

        expect(html).toContain('message_id');
        expect(html).toContain('-123456');
        expect(html).toContain('ntMsgSeq');
        expect(html).toContain('mock id');
        expect(html).toContain('OneBot 段');
    });

    it('shows reactions as chips with a count and whether the identity reacted', () => {
        const html = renderRow(
            {
                reactions: [
                    { emojiId: '4', uins: [20001, 20002] },
                    { emojiId: '128077', uins: [BOT] },
                ],
            },
            { reacted: new Set(['128077']) },
        );

        expect(html).toContain('aria-label="添加表情回应 4（2 人）"');
        expect(html).toContain('aria-label="取消表情回应 128077（1 人）"');
        expect(html).toContain('aria-pressed="true"');
    });

    it('flags essence and respects reduce-motion for the flash fade', () => {
        const html = renderRow(
            { essence: true, essenceBy: 20002 },
            { flash: true, reduceMotion: true },
        );

        expect(html).toContain('data-flash="true"');
        expect(html).toContain('transition-none');
        expect(html).toContain('精华消息');
    });
});

describe('system line rendering', () => {
    it('is centred, grey and has no controls', () => {
        const html = renderToStaticMarkup(
            <ul>
                <SystemLine
                    entry={{
                        kind: 'system',
                        id: 's1',
                        n: 0,
                        scope: 'group',
                        conversationKey: 'g_30001',
                        time: 1_700_000_000,
                        text: '张三 加入了群聊',
                    }}
                />
            </ul>,
        );

        expect(html).toContain('justify-center');
        expect(html).toContain('text-muted-foreground');
        expect(html).toContain('张三 加入了群聊');
        expect(html).not.toContain('<button');
        expect(html).toContain('data-entry-id="s1"');
    });
});

describe('conversation list', () => {
    it('renders server order with unread badges and the bot-absent marker', () => {
        const html = renderToStaticMarkup(
            <ConversationList
                conversations={conversations}
                world={world}
                selectedKey="u_20001"
                onSelect={() => undefined}
            />,
        );

        const groupAt = html.indexOf('data-conversation-key="g_30001"');
        const privateAt = html.indexOf('data-conversation-key="u_20001"');
        const absentAt = html.indexOf('data-conversation-key="g_30003"');

        expect(groupAt).toBeGreaterThan(-1);
        expect(groupAt).toBeLessThan(privateAt);
        expect(absentAt).toBeGreaterThan(-1);
        expect(html).toContain('aria-label="3 条未读"');
        expect(html).toContain('bot 不在群');
        expect(html).toContain('刚刚');
        expect(html).toMatch(/aria-current="true" data-conversation-key="u_20001"/);
        expect(html).toContain('aria-label="搜索会话"');
        expect(html).toContain('会话筛选');
    });

    it('explains an empty list', () => {
        const html = renderToStaticMarkup(
            <ConversationList
                conversations={[]}
                world={world}
                selectedKey={null}
                onSelect={() => undefined}
            />,
        );

        expect(html).toContain('暂无会话');
    });
});

describe('chat page view', () => {
    it('opens the conversation the URL names before the list carries it', () => {
        state.data = { ...snapshot(), conversations: [] };

        const html = renderToStaticMarkup(
            <MockChatView
                search={{ conversation: 'g_30001' }}
                onConversationChange={() => undefined}
            />,
        );

        expect(html).toContain('data-selected-conversation="g_30001"');
        expect(html).toContain('测试群');
        expect(html).toContain('data-conversation-key="g_30001"');
        expect(html).toContain('以谁的身份发言');
        expect(html).toContain('会话信息');
        expect(html).not.toContain('会话不存在');
    });

    it('reports a deep-linked conversation that never exists', () => {
        const html = renderToStaticMarkup(
            <MockChatView
                search={{ conversation: 'g_99999' }}
                onConversationChange={() => undefined}
            />,
        );

        expect(html).toContain('会话不存在');
        expect(html).toContain('g_99999');
        expect(html).not.toContain('以谁的身份发言');
    });

    it('asks for a conversation when none is open', () => {
        const html = renderToStaticMarkup(
            <MockChatView search={{}} onConversationChange={() => undefined} />,
        );

        expect(html).toContain('选择一个会话开始对话');
        expect(html).not.toContain('data-selected-conversation');
    });

    it('shows one column at a time on narrow screens', () => {
        state.wide = false;
        state.medium = false;

        const html = renderToStaticMarkup(
            <MockChatView
                search={{ conversation: 'u_20001' }}
                onConversationChange={() => undefined}
            />,
        );

        // Every panel carries `overflow-hidden`; only the hidden columns carry the `hidden` class.
        const classes = [...html.matchAll(/<div data-ui-surface="panel" class="([^"]*)"/g)].map(
            (match) => (match[1] ?? '').split(/\s+/),
        );

        // list, stream and info exist; only the stream (the deep-linked column) is visible.
        expect(classes).toHaveLength(3);
        expect(classes.filter((tokens) => tokens.includes('hidden'))).toHaveLength(2);
        expect(classes.some((tokens) => !tokens.includes('hidden'))).toBe(true);
        expect(html).toContain('aria-label="返回会话列表"');
        expect(html).toContain('aria-label="会话信息"');
        expect(html).toContain('aria-label="返回消息"');
    });

    it('keeps the info column in a sheet between md and lg', () => {
        state.wide = false;
        state.medium = true;

        const html = renderToStaticMarkup(
            <MockChatView
                search={{ conversation: 'g_30001' }}
                onConversationChange={() => undefined}
            />,
        );

        expect((html.match(/data-ui-surface="panel"/g) ?? []).length).toBe(2);
        expect(html).toContain('aria-label="会话信息"');
        expect(html).not.toContain('aria-label="返回会话列表"');
    });

    it('disables the composer with the reason when the bot is not in the group', () => {
        const html = renderToStaticMarkup(
            <MockChatView
                search={{ conversation: 'g_30003' }}
                onConversationChange={() => undefined}
            />,
        );

        expect(html).toContain('bot 不在群 30003 中，消息不会被送达');
        expect(html).toContain('bot 不在群内，消息不会送达');
    });

    it('fixes the identity to the peer in a private chat and hides the role override', () => {
        const html = renderToStaticMarkup(
            <MockChatView
                search={{ conversation: 'u_20001' }}
                onConversationChange={() => undefined}
            />,
        );

        expect(html).toContain('data-identity="20001"');
        expect(html).not.toContain('aria-label="选择发言身份"');
        expect(html).not.toContain('角色覆盖');
        expect(html).toContain('正在输入');
        expect(html).toContain('正在录音');
        expect(html).toContain('名片点赞');
        expect(html).toContain('删除好友');
    });

    it('lists group members with roles, titles and mute state in the info column', () => {
        const html = renderToStaticMarkup(
            <MockChatView
                search={{ conversation: 'g_30001' }}
                onConversationChange={() => undefined}
            />,
        );

        expect(html).toContain('data-member-uin="20002"');
        expect(html).toContain('管理员');
        expect(html).toContain('永久禁言');
        expect(html).toContain('群主');
        expect(html).toContain('data-member-uin="1234567890"');
        expect(html).toContain('邀请入群');
        expect(html).toContain('解散群');
        expect(html).toContain('把 bot 踢出群');
    });

    it('renders the preset fault toggles with hits and one-shot trigger', () => {
        const html = renderToStaticMarkup(
            <FaultPanel
                conversationKey="g_30001"
                conversationRef={{ kind: 'group', groupId: 30001 }}
                faults={faults}
            />,
        );

        expect(html).toContain('aria-label="启用 下一次发送失败"');
        expect(html).toContain('aria-label="启用 所有发送延迟 2 秒"');
        expect(html).toContain('aria-checked="true"');
        expect(html).toContain('命中 2 · 不限次数');
        expect(html).toContain('剩余 1 次');
        expect((html.match(/立即触发一次/g) ?? []).length).toBe(1);
        expect(html).toContain('添加仅作用于当前会话的规则');
    });

    it('confirms a scoped rule deletion and only then calls the API', async () => {
        const custom: MockFaultRule = {
            id: 'custom-1',
            name: '群发送失败一次',
            enabled: true,
            method: 'message.send*',
            scope: { kind: 'group', groupId: 30001 },
            effect: { type: 'error', message: 'boom' },
            hits: 3,
        };

        // The row offers the delete; the panel itself never deletes on click.
        const panel = renderToStaticMarkup(
            <FaultPanel
                conversationKey="g_30001"
                conversationRef={{ kind: 'group', groupId: 30001 }}
                faults={[...faults, custom]}
            />,
        );
        expect(panel).toContain('aria-label="删除规则 群发送失败一次"');
        expect(state.api.mock.removeFault).not.toHaveBeenCalled();

        const html = renderToStaticMarkup(
            <RemoveFaultDialog rule={custom} onOpenChange={() => undefined} />,
        );

        expect(html).toContain('role="dialog"');
        expect(html).toContain('删除故障规则');
        expect(html).toContain('删除「群发送失败一次」（message.send* · 仅 群 30001）');
        expect(state.api.mock.removeFault).not.toHaveBeenCalled();

        // Pressing the dialog's confirm is what reaches the API, with the rule's id.
        state.runAction.mockImplementationOnce(async (_options, action) => action());
        const confirm = elementWithText(state.modalProps?.footer, '删除');
        await confirm?.props.onClick();
        expect(state.api.mock.removeFault).toHaveBeenCalledWith('custom-1');
    });

    it('resolves bot-sent at segments to names from the world in the stream', () => {
        state.data = snapshot([
            message({
                elements: [
                    { type: 'at', targetUin: 20004 },
                    { type: 'text', text: ' 看这里' },
                ],
            }),
        ]);
        const html = renderToStaticMarkup(
            <MockChatView
                search={{ conversation: 'g_30001' }}
                onConversationChange={() => undefined}
            />,
        );

        expect(html).toContain('@夜雨声烦');
        expect(html).toContain('看这里');
    });

    it('wires the page to the route search and replace-navigation', () => {
        state.search = { conversation: 'g_30001', highlight: -123456 };
        state.data = snapshot([message()]);
        const html = renderToStaticMarkup(<MockChatPage />);

        expect(html).toContain('data-selected-conversation="g_30001"');
        expect(html).toContain('data-onebot-message-id="-123456"');
        expect(state.navigate).not.toHaveBeenCalled();
    });
});

describe('composer', () => {
    it('offers members and non-members as identities with the role override and @Bot', () => {
        const html = renderToStaticMarkup(
            <ComposerArea
                conversation={conversations[0]!}
                conversationKey="g_30001"
                world={world}
                botUin={BOT}
                identity={20001}
                onIdentityChange={() => undefined}
                roleOverride="none"
                onRoleOverrideChange={() => undefined}
                replyTarget={null}
                onClearReply={() => undefined}
                disabledReason={null}
                onSent={() => undefined}
            />,
        );

        expect(html).toContain('aria-label="选择发言身份"');
        expect(html).toContain('群主张三');
        expect(html).toContain('群内角色：群主');
        expect(html).toContain('角色覆盖: 不覆盖');
        expect(html).toContain('@Bot');
        expect(html).toContain('aria-label="消息内容"');
        expect(html).toContain('按原文发送');
        expect(html).toContain('Enter 发送');
        expect(html).not.toContain('role="alert"');
    });

    it('shows a dismissible quote bar while replying', () => {
        const html = renderToStaticMarkup(
            <ComposerArea
                conversation={conversations[0]!}
                conversationKey="g_30001"
                world={world}
                botUin={BOT}
                identity={20001}
                onIdentityChange={() => undefined}
                roleOverride="admin"
                onRoleOverrideChange={() => undefined}
                replyTarget={message()}
                onClearReply={() => undefined}
                disabledReason={null}
                onSent={() => undefined}
            />,
        );

        expect(html).toContain('aria-label="取消回复"');
        expect(html).toContain('回复');
        expect(html).toContain('hello');
        expect(html).toContain('覆盖为管理员');
    });

    it('keeps the composer visible but inert with the reason when sending is impossible', () => {
        const html = renderToStaticMarkup(
            <ComposerArea
                conversation={conversations[0]!}
                conversationKey="g_30001"
                world={world}
                botUin={BOT}
                identity={20001}
                onIdentityChange={() => undefined}
                roleOverride="none"
                onRoleOverrideChange={() => undefined}
                replyTarget={null}
                onClearReply={() => undefined}
                disabledReason="bot 不在群 30001 中"
                onSent={() => undefined}
            />,
        );

        expect(html).toContain('bot 不在群 30001 中');
        expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*发送/);
    });
});

describe('group and private panels', () => {
    it('renders nothing actionable for a group the world does not know', () => {
        const html = renderToStaticMarkup(
            <GroupPanel groupId={30009} world={world} botUin={BOT} />,
        );

        expect(html).toContain('该群已不存在');
        expect(html).not.toContain('<button');
    });

    it('hides delete-friend for a non-friend peer', () => {
        const html = renderToStaticMarkup(
            <PrivatePanel
                conversation={{
                    ...conversations[2]!,
                    key: 'u_20006',
                    peerUin: 20006,
                    title: '路人甲',
                    avatarUin: 20006,
                }}
                world={world}
                botUin={BOT}
            />,
        );

        expect(html).toContain('非好友');
        expect(html).toContain('加为好友');
        expect(html).not.toContain('删除好友');
    });
});
