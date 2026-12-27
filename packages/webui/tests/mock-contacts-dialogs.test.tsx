import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GenerateUsersDialog } from '../src/components/mock/contacts/generate-users-dialog';
import { GroupFormDialog } from '../src/components/mock/contacts/group-form-dialog';
import { MemberEditDialog } from '../src/components/mock/contacts/member-edit-dialog';
import { RequestDialog } from '../src/components/mock/contacts/request-dialog';
import { memberPickerOptions } from '../src/components/mock/contacts/shared';
import { TransferOwnerDialog } from '../src/components/mock/contacts/transfer-owner-dialog';
import { UserFormDialog } from '../src/components/mock/contacts/user-form-dialog';
import type { MockGroup, MockMember, MockUser } from '../src/lib/api/mock-types';

const BOT_UIN = 1234567890;

vi.mock('@/lib/api', () => ({ useApi: () => ({ mock: {} }) }));
vi.mock('@/contexts/ActionFeedbackContext', () => ({
    useActionFeedback: () => ({ runAction: vi.fn() }),
    actionErrorMessage: (error: unknown) =>
        error instanceof Error ? error.message : String(error),
}));
vi.mock('@/contexts/ThemeContext', () => ({
    useTheme: () => ({ appearance: { disableMotion: true } }),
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
            <h1>{title as string}</h1>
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

const users = [
    user(BOT_UIN, 'MockBot'),
    user(20001, '夜雨声烦', { isFriend: true }),
    user(20003, 'Luna'),
    user(20004, '大橘为重'),
];
const groups = [
    group(30003, 'bot 不在的群', 20001, [member(20001, 'owner'), member(20003, 'member')]),
];
const store = { refreshWorld: vi.fn(async () => undefined) };
const noop = () => undefined;
const never = () => new Promise<void>(() => undefined);

describe('UserFormDialog', () => {
    it('creates a user with the friend switch', () => {
        const markup = renderToStaticMarkup(
            <UserFormDialog
                user={null}
                existingUins={new Set([20001])}
                onClose={noop}
                onSubmit={never}
            />,
        );

        expect(markup).toContain('添加用户');
        expect(markup).toContain('QQ 号');
        expect(markup).toContain('设为 bot 的好友');
        expect(markup).not.toMatch(/readonly=""/i);
    });

    it('edits a user with a locked uin', () => {
        const markup = renderToStaticMarkup(
            <UserFormDialog
                user={users[1]!}
                existingUins={new Set()}
                onClose={noop}
                onSubmit={never}
            />,
        );

        expect(markup).toContain('编辑用户');
        expect(markup).toMatch(/readonly=""/i);
        expect(markup).toContain('value="20001"');
        expect(markup).toContain('value="夜雨声烦"');
    });

    it('hides the friend switch for the bot', () => {
        const markup = renderToStaticMarkup(
            <UserFormDialog
                user={users[0]!}
                existingUins={new Set()}
                onClose={noop}
                onSubmit={never}
            />,
        );

        expect(markup).toContain('编辑 bot 资料');
        expect(markup).not.toContain('设为 bot 的好友');
    });
});

describe('RequestDialog', () => {
    it('locks the applicant for a user-row shortcut and explains the event', () => {
        const markup = renderToStaticMarkup(
            <RequestDialog
                kind="friend"
                users={users}
                groups={groups}
                botUin={BOT_UIN}
                store={store}
                fromUin={20004}
                onClose={noop}
            />,
        );

        expect(markup).toContain('发起好友申请');
        expect(markup).toContain('friend_request');
        expect(markup).toContain('已由用户行指定');
        expect(markup).toMatch(/readonly=""/i);
        expect(markup).toContain('大橘为重 (20004)');
        expect(markup).not.toContain('选择群');
    });

    it('locks the group for a group-card shortcut and only offers members as inviters', () => {
        const markup = renderToStaticMarkup(
            <RequestDialog
                kind="invite"
                users={users}
                groups={groups}
                botUin={BOT_UIN}
                store={store}
                groupId={30003}
                onClose={noop}
            />,
        );

        expect(markup).toContain('邀请 bot 入群');
        expect(markup).toContain('subType = invite');
        expect(markup).toContain('已由群卡片指定');
        expect(markup).toContain('value="bot 不在的群"');
        expect(markup).toContain('必须是该群的成员');
        expect(markup).toContain('夜雨声烦');
        expect(markup).not.toContain('大橘为重');
    });

    it('explains when nobody can act', () => {
        const markup = renderToStaticMarkup(
            <RequestDialog
                kind="friend"
                users={[users[0]!, users[1]!]}
                groups={groups}
                botUin={BOT_UIN}
                store={store}
                onClose={noop}
            />,
        );

        expect(markup).toContain('没有非好友的用户');
        expect(markup).toContain('发起');
    });
});

describe('GenerateUsersDialog', () => {
    it('asks for a count, a seed and the friend choice', () => {
        const markup = renderToStaticMarkup(
            <GenerateUsersDialog onClose={noop} onSubmit={never} />,
        );

        expect(markup).toContain('批量生成虚拟用户');
        expect(markup).toContain('生成数量');
        expect(markup).toContain('1～5000');
        expect(markup).toContain('设为好友');
        expect(markup).toContain('21000');
    });
});

describe('GroupFormDialog', () => {
    it('asks for an owner when creating', () => {
        const markup = renderToStaticMarkup(
            <GroupFormDialog group={null} users={users} onClose={noop} onSubmit={never} />,
        );

        expect(markup).toContain('创建群');
        expect(markup).toContain('选择群主');
        expect(markup).not.toMatch(/readonly=""/i);
    });

    it('pre-fills the group and locks its id when editing', () => {
        const markup = renderToStaticMarkup(
            <GroupFormDialog group={groups[0]!} users={users} onClose={noop} onSubmit={never} />,
        );

        expect(markup).toContain('编辑群「bot 不在的群」');
        expect(markup).toContain('value="30003"');
        expect(markup).toMatch(/readonly=""/i);
        expect(markup).toContain('value="200"');
        expect(markup).not.toContain('选择群主');
    });
});

describe('MemberEditDialog', () => {
    it('never offers the owner role and keeps a mute unless asked', () => {
        const owner = renderToStaticMarkup(
            <MemberEditDialog
                member={member(20001, 'owner', { nickname: '夜雨' })}
                onClose={noop}
                onSubmit={never}
            />,
        );

        expect(owner).toContain('value="群主"');
        expect(owner).toMatch(/readonly=""/i);
        expect(owner).toContain('群主只能通过「转让群主」更改');

        const muted = renderToStaticMarkup(
            <MemberEditDialog
                member={member(20003, 'member', {
                    nickname: 'Luna',
                    shutUpUntil: 0xffffffff,
                    muted: true,
                })}
                onClose={noop}
                onSubmit={never}
            />,
        );

        expect(muted).toContain('当前：永久禁言');
    });
});

describe('TransferOwnerDialog', () => {
    // Picker options live in a floating panel that static markup never opens, so
    // the candidate list is checked through its option builder and the trigger
    // shows only the pre-selected member.
    const members = [
        member(20001, 'owner', { nickname: '夜雨' }),
        member(20003, 'member', { nickname: 'Luna' }),
    ];

    it('offers every member but the owner', () => {
        expect(memberPickerOptions(members.filter((entry) => entry.role !== 'owner'))).toEqual([
            { value: '20003', label: 'Luna', sub: '20003', avatar: '/mock-avatar/20003' },
        ]);

        const markup = renderToStaticMarkup(
            <TransferOwnerDialog groupId={30003} members={members} store={store} onClose={noop} />,
        );

        expect(markup).toContain('aria-label="选择新群主"');
        expect(markup).toContain('Luna');
        expect(markup).not.toContain('夜雨');

        // A pre-selected candidate leaves the confirm button enabled.
        const footer = markup.slice(markup.indexOf('<footer>'));
        expect(footer).toContain('转让');
        expect(footer).not.toContain('disabled=""');
    });

    it('explains when there is nobody to hand the group to', () => {
        const markup = renderToStaticMarkup(
            <TransferOwnerDialog
                groupId={30003}
                members={[member(20001, 'owner')]}
                store={store}
                onClose={noop}
            />,
        );

        expect(markup).toContain('群里没有其他成员可以接任');

        const footer = markup.slice(markup.indexOf('<footer>'));
        expect(footer).toContain('转让');
        expect(footer).toContain('disabled=""');
    });
});

describe('dialog copy', () => {
    it('renders every dialog without stray line-wrap spaces between Chinese characters', () => {
        const markup = [
            <UserFormDialog
                key="u1"
                user={null}
                existingUins={new Set()}
                onClose={noop}
                onSubmit={never}
            />,
            <UserFormDialog
                key="u2"
                user={users[0]!}
                existingUins={new Set()}
                onClose={noop}
                onSubmit={never}
            />,
            <RequestDialog
                key="r1"
                kind="friend"
                users={users}
                groups={groups}
                botUin={BOT_UIN}
                store={store}
                fromUin={20004}
                onClose={noop}
            />,
            <RequestDialog
                key="r2"
                kind="invite"
                users={users}
                groups={groups}
                botUin={BOT_UIN}
                store={store}
                groupId={30003}
                onClose={noop}
            />,
            <RequestDialog
                key="r3"
                kind="add"
                users={users}
                groups={groups}
                botUin={BOT_UIN}
                store={store}
                onClose={noop}
            />,
            <GenerateUsersDialog key="g1" onClose={noop} onSubmit={never} />,
            <GroupFormDialog key="g2" group={null} users={users} onClose={noop} onSubmit={never} />,
            <GroupFormDialog
                key="g3"
                group={groups[0]!}
                users={users}
                onClose={noop}
                onSubmit={never}
            />,
            <MemberEditDialog
                key="m1"
                member={member(20001, 'owner', { nickname: '夜雨' })}
                onClose={noop}
                onSubmit={never}
            />,
            <MemberEditDialog
                key="m2"
                member={member(20003, 'member', {
                    nickname: 'Luna',
                    shutUpUntil: 0xffffffff,
                    muted: true,
                })}
                onClose={noop}
                onSubmit={never}
            />,
            <TransferOwnerDialog
                key="t1"
                groupId={30003}
                members={[
                    member(20001, 'owner', { nickname: '夜雨' }),
                    member(20003, 'member', { nickname: 'Luna' }),
                ]}
                store={store}
                onClose={noop}
            />,
        ]
            .map((element) => renderToStaticMarkup(element))
            .join('\n');
        // Tags become line breaks so neighbouring elements are not glued together.
        const text = markup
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
