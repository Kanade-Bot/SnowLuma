import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockContactsPage } from '../src/components/pages/mock-contacts-page';
import { memberRemovalCopy } from '../src/components/mock/contacts/member-removal';
import { MockRequestList } from '../src/components/mock/contacts/request-list';
import type {
    MockGroup,
    MockMember,
    MockRequest,
    MockStatus,
    MockUser,
    MockWorld,
} from '../src/lib/api/mock-types';

const BOT_UIN = 1234567890;

const state = vi.hoisted(() => ({
    world: null as MockWorld | null,
    error: null as string | null,
    statusInfo: null as MockStatus | null,
    store: { refreshWorld: vi.fn(async () => undefined), refreshAll: vi.fn(async () => undefined) },
    api: { mock: { removeMember: vi.fn(async () => ({ success: true })) } },
    clicks: [] as Array<{ label: string; onClick: () => unknown }>,
    confirms: [] as Array<{
        title: string;
        open: boolean;
        destructive: boolean;
        onConfirm: () => unknown;
        onOpenChange: (open: boolean) => void;
    }>,
}));

vi.mock('@/components/mock/mock-shell', () => ({ useMockWorkspace: () => state.store }));
vi.mock('@/hooks/use-mock-data', () => ({
    useMockData: () => ({ world: state.world, error: state.error, statusInfo: state.statusInfo }),
}));
vi.mock('@/lib/api', () => ({ useApi: () => state.api }));
vi.mock('@/contexts/ActionFeedbackContext', () => ({
    useActionFeedback: () => ({
        runAction: (_options: unknown, action: () => unknown) => action(),
    }),
    actionErrorMessage: (error: unknown) =>
        error instanceof Error ? error.message : String(error),
}));
vi.mock('@/contexts/ThemeContext', () => ({
    useTheme: () => ({ appearance: { disableMotion: true } }),
}));
// Buttons and confirmations are recorded so a handler can be invoked from a
// static render; the real Modal needs a document and renders nothing here.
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
        state.clicks.push({
            label: (ariaLabel ?? text).trim(),
            onClick: onClick ?? (() => undefined),
        });
        return (
            <button {...rest} aria-label={ariaLabel} onClick={onClick}>
                {children as React.ReactNode}
            </button>
        );
    },
}));
vi.mock('@/components/confirm-dialog', () => ({
    ConfirmDialog: ({
        title,
        open,
        destructive,
        onConfirm,
        onOpenChange,
    }: {
        title: string;
        open: boolean;
        destructive: boolean;
        onConfirm: () => unknown;
        onOpenChange: (open: boolean) => void;
    }) => {
        state.confirms.push({ title, open, destructive, onConfirm, onOpenChange });
        return null;
    },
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

function seedWorld(): MockWorld {
    return {
        version: 7,
        botUin: BOT_UIN,
        botStatus: { status: 11, extStatus: 0, batteryStatus: 80, setTime: 1767225600 },
        online: true,
        users: [
            user(BOT_UIN, 'MockBot', { sign: 'SnowLuma mock 账号', level: 64 }),
            user(20001, '夜雨声烦', { isFriend: true }),
            user(20002, '青衫客', { isFriend: true, remark: '同事' }),
            user(20003, 'Luna', { isFriend: true }),
            user(20004, '大橘为重'),
        ],
        groups: [
            group(30001, '摸鱼研究所', 20001, [
                member(20001, 'owner'),
                member(20002, 'admin'),
                member(BOT_UIN, 'member'),
                member(20003, 'member', { card: '月亮' }),
                member(20004, 'member', {
                    nickname: '大橘为重',
                    shutUpUntil: 0xffffffff,
                    muted: true,
                }),
            ]),
            group(
                30002,
                'Bot 调试群',
                BOT_UIN,
                [member(BOT_UIN, 'owner'), member(20001, 'admin')],
                {
                    allMuted: true,
                    allMutedUntil: 0xffffffff,
                },
            ),
            group(30003, 'bot 不在的群', 20001, [member(20001, 'owner')]),
        ],
        requests: [],
    };
}

function renderContacts(
    world: MockWorld | null = seedWorld(),
    error: string | null = null,
): string {
    state.world = world;
    state.error = error;
    return renderToStaticMarkup(<MockContactsPage />);
}

describe('MockContactsPage', () => {
    it('shows the skeleton while the world loads and an error with a retry when it fails', () => {
        const loading = renderContacts(null, null);

        expect(loading).toContain('aria-busy="true"');
        expect(loading).not.toContain('<table');

        const failed = renderContacts(null, '网络错误');

        expect(failed).toContain('加载 mock 世界失败：网络错误');
        expect(failed).toContain('重试');
    });

    it('renders the bot account with its recorded status and world counts', () => {
        state.statusInfo = {
            mode: 'mock',
            bot: { uin: BOT_UIN, nickname: 'MockBot' },
            online: true,
            mediaBase: '',
            worldVersion: 7,
            counts: { users: 5, friends: 3, groups: 3, messages: 2, pendingRequests: 1 },
            activeFaults: 0,
        };
        const markup = renderContacts();

        expect(markup).toContain('MockBot');
        expect(markup).toContain('QQ 1234567890');
        expect(markup).toContain('OneBot 会话在线');
        expect(markup).toContain('5 个用户');
        expect(markup).toContain('3 个好友');
        expect(markup).toContain('batteryStatus');
        expect(markup).toContain('data-badge="bot"');
    });

    it('marks friends and the bot and counts group memberships', () => {
        const markup = renderContacts();

        const rowOf = (uin: number) => {
            const start = markup.indexOf(`data-user-uin="${uin}"`);
            const end = markup.indexOf('</tr>', start);
            return markup.slice(start, end);
        };

        expect(rowOf(20001)).toContain('data-badge="friend"');
        expect(rowOf(20001)).toContain('3 个群');
        expect(rowOf(20001)).toContain('data-badge="owner"');
        expect(rowOf(20004)).not.toContain('data-badge="friend"');
        expect(rowOf(20004)).toContain('1 个群');
        expect(rowOf(20004)).toContain('发起好友申请');
        expect(rowOf(20002)).toContain('同事');
        expect(rowOf(BOT_UIN)).toContain('data-badge="bot"');
        expect(rowOf(BOT_UIN)).not.toContain('删除用户');
    });

    it('shows every group with its mute state and the bot role, and gates the request shortcuts', () => {
        const markup = renderContacts();

        const cardOf = (groupId: number) => {
            const start = markup.indexOf(`data-group-id="${groupId}"`);
            const next = markup.indexOf('data-group-id="', start + 10);
            return markup.slice(start, next < 0 ? undefined : next);
        };

        expect(cardOf(30002)).toContain('data-badge="mute-all"');
        expect(cardOf(30002)).toContain('bot 是群主');
        expect(cardOf(30002)).toContain('发起入群申请');
        expect(cardOf(30002)).not.toContain('邀请 bot 入群');
        expect(cardOf(30001)).toContain('bot 是成员');
        expect(cardOf(30001)).not.toContain('发起入群申请');
        expect(cardOf(30001)).toContain('永久禁言');
        expect(cardOf(30001)).toContain('月亮');
        expect(cardOf(30003)).toContain('邀请 bot 入群');
        expect(cardOf(30003)).not.toContain('data-badge="bot-role"');
    });

    it('offers the whole-world operations', () => {
        const markup = renderContacts();

        expect(markup).toContain('导出 JSON');
        expect(markup).toContain('导入 JSON');
        expect(markup).toContain('恢复种子数据');
        expect(markup).toContain('当前世界版本：7');
    });

    it('renders Chinese copy without stray line-wrap spaces', () => {
        // Tags become line breaks so neighbouring elements are not glued together;
        // attributes (which may hold `编辑 夜雨声烦` on purpose) are dropped.
        const text = renderContacts()
            .replace(/<[^>]+>/g, '\n')
            .replaceAll('&amp;', '&')
            .replaceAll('&lt;', '<')
            .replaceAll('&gt;', '>')
            .replaceAll('&quot;', '"')
            .replaceAll('&#x27;', "'");
        const cjk = String.raw`[\p{Script=Han}\u3000-\u303f\uff00-\uffef]`;
        const stray = text.match(new RegExp(`.{0,10}${cjk} ${cjk}.{0,10}`, 'u'));

        expect(stray?.[0] ?? '').toBe('');
    });
});

describe('MockRequestList', () => {
    const groups = [group(30003, 'bot 不在的群', 20001, [member(20001, 'owner')])];
    const store = { refreshWorld: vi.fn(async () => undefined) };

    function renderRequests(requests: MockRequest[]): string {
        return renderToStaticMarkup(
            <MockRequestList requests={requests} groups={groups} store={store} />,
        );
    }

    it('puts pending requests first and gives them approve / reject controls', () => {
        const markup = renderRequests([
            request({
                flag: 'mock-req-1',
                onebotFlag: 'mock-req-1',
                sequence: 1,
                status: 'approved',
                time: 10,
            }),
            request({
                flag: 'mock-req-2',
                onebotFlag: 'mock-req-2',
                sequence: 2,
                status: 'pending',
                time: 20,
            }),
            request({
                flag: 'mock-req-3',
                onebotFlag: 'mock-req-3',
                sequence: 3,
                status: 'pending',
                time: 30,
            }),
        ]);

        expect(markup.indexOf('data-request-status="pending"')).toBeLessThan(
            markup.indexOf('data-request-status="approved"'),
        );
        expect(markup.indexOf('mock-req-3')).toBeLessThan(markup.indexOf('mock-req-2'));
        expect(markup).toContain('通过');
        expect(markup).toContain('拒绝');
        expect(markup).toContain('bot 通过这个 flag 处理该申请');
    });

    it('labels who resolved each request and why', () => {
        const markup = renderRequests([
            request({
                flag: 'mock-req-1',
                onebotFlag: 'mock-req-1',
                status: 'approved',
                resolvedBy: 'bot',
            }),
            request({
                flag: 'mock-req-2',
                onebotFlag: 'mock-req-2',
                status: 'rejected',
                resolvedBy: 'tester',
                reason: 'spam',
            }),
        ]);

        expect(markup).toContain('data-request-resolved-by="bot"');
        expect(markup).toContain('由 bot 处理');
        expect(markup).toContain('data-request-resolved-by="tester"');
        expect(markup).toContain('由测试者处理');
        expect(markup).toContain('原因：spam');
        expect(markup).not.toContain('data-request-status="pending"');
    });

    it('shows the canonical flag for group requests and names the group', () => {
        const markup = renderRequests([
            request({
                flag: 'mock-req-4',
                onebotFlag: 'slreq:1:4:30003:2:0',
                sequence: 4,
                type: 'group_invite',
                fromUin: 20001,
                fromNickname: '夜雨声烦',
                groupId: 30003,
                groupName: 'bot 不在的群',
            }),
        ]);

        expect(markup).toContain('slreq:1:4:30003:2:0');
        expect(markup).toContain('邀请 bot 入群');
        expect(markup).toContain('bot 不在的群（30003）');
    });

    it('says so when there is nothing to show', () => {
        expect(renderRequests([])).toContain('暂无请求');
    });
});

describe('member removal confirmations', () => {
    const target = member(20004, 'member', { nickname: '大橘为重' });

    function click(label: string): void {
        const hit = state.clicks.filter((entry) => entry.label === label).at(-1);

        if (!hit) {
            throw new Error(`no button captured for ${label}`);
        }

        hit.onClick();
    }

    function removalDialog() {
        // The removal dialog defaults to its kick copy while closed; group 30001's is the first.
        const hit = state.confirms.filter((entry) => entry.title === '移出群聊')[0];

        if (!hit) {
            throw new Error('no removal dialog captured');
        }

        return hit;
    }

    beforeEach(() => {
        vi.clearAllMocks();
        state.clicks.length = 0;
        state.confirms.length = 0;
    });

    it('words a leave and a kick differently and defaults to something neutral', () => {
        const neutral = memberRemovalCopy(null, '摸鱼研究所', '夜雨声烦');
        const leave = memberRemovalCopy(
            { member: target, mode: 'leave' },
            '摸鱼研究所',
            '夜雨声烦',
        );
        const kick = memberRemovalCopy({ member: target, mode: 'kick' }, '摸鱼研究所', '夜雨声烦');

        expect(neutral.title).toBe('移出群聊');
        expect(leave).toEqual({
            title: '退群',
            description:
                '将让大橘为重（20004）主动退出「摸鱼研究所」。bot 会收到 group_decrease（leave）通知；退群是成员自己的行为，不涉及操作者。',
            confirmText: '退群',
        });
        expect(kick).toEqual({
            title: '移出群聊',
            description:
                '将把大橘为重（20004）移出「摸鱼研究所」。bot 会收到 group_decrease（kick）通知，操作者为夜雨声烦。',
            confirmText: '移出',
        });
    });

    it('confirms before a member leaves, then removes them without an operator', async () => {
        renderContacts();
        const dialog = removalDialog();

        expect(dialog).toMatchObject({ open: false, destructive: true });
        click('大橘为重 退群');
        expect(state.api.mock.removeMember).not.toHaveBeenCalled();

        await dialog.onConfirm();

        expect(state.api.mock.removeMember).toHaveBeenCalledWith(30001, 20004, {
            leaveType: 'leave',
        });
        expect(state.store.refreshWorld).toHaveBeenCalled();
    });

    it('confirms before a kick, then names the group operator', async () => {
        renderContacts();
        const dialog = removalDialog();

        click('踢出 大橘为重');
        expect(state.api.mock.removeMember).not.toHaveBeenCalled();

        await dialog.onConfirm();

        expect(state.api.mock.removeMember).toHaveBeenCalledWith(30001, 20004, {
            leaveType: 'kick',
            operatorUin: 20001,
        });
    });

    it('cancelling clears the pending removal so nothing is removed', async () => {
        renderContacts();
        const dialog = removalDialog();

        click('踢出 大橘为重');
        // ConfirmDialog reports a cancel through onOpenChange(false).
        dialog.onOpenChange(false);
        await dialog.onConfirm();

        expect(state.api.mock.removeMember).not.toHaveBeenCalled();
    });
});
