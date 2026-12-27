import { useMemo, useState } from 'react';
import { Pencil, Plus, Send, Sparkles, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useFlashMessage } from '@/hooks/use-flash-message';
import type { MockStore } from '@/hooks/use-mock-data';
import { mockAvatarUrl, type MockUser, type MockWorld } from '@/lib/api/mock-types';
import { GenerateUsersDialog } from './generate-users-dialog';
import { describeGenerated, type GenerateFormValue } from './generate-users';
import { FlashText, InlineError } from './mock-ui';
import { RequestDialog } from './request-dialog';
import {
    SEX_LABELS,
    filterUsers,
    groupMembershipCounts,
    ownedGroupIds,
    userDisplay,
} from './shared';
import { UserFormDialog } from './user-form-dialog';
import type { UserFormValue } from './user-form';
import { useMockAction } from './use-mock-action';

/** Rendering thousands of generated users at once would freeze the page; narrow the search instead. */
const ROW_LIMIT = 200;

interface UsersSectionProps {
    world: MockWorld;
    store: Pick<MockStore, 'refreshWorld'>;
}

export function UsersSection({ world, store }: UsersSectionProps) {
    const { api, run, busy, error, clearError } = useMockAction();
    const { msg, flash, setMsg } = useFlashMessage();
    const [query, setQuery] = useState('');
    const [editor, setEditor] = useState<{ user: MockUser | null } | null>(null);
    const [generating, setGenerating] = useState(false);
    const [pendingDelete, setPendingDelete] = useState<MockUser | null>(null);
    const [requestFor, setRequestFor] = useState<MockUser | null>(null);
    const { users, groups, botUin } = world;
    const memberships = useMemo(() => groupMembershipCounts(groups), [groups]);
    const owners = useMemo(() => ownedGroupIds(groups), [groups]);
    const matches = useMemo(() => filterUsers(users, query), [users, query]);
    const visible = matches.slice(0, ROW_LIMIT);

    const refresh = async () => {
        await store.refreshWorld();
        setMsg(null);
    };

    const saveUser = async (value: UserFormValue) => {
        const existing = editor?.user;
        const result = await run(
            {
                title: existing ? '正在保存用户' : '正在添加用户',
                successTitle: existing ? '用户已保存' : '用户已添加',
                successDetail: existing
                    ? undefined
                    : `${value.create.nickname}（${value.create.uin}）`,
                errorTitle: existing ? '保存用户失败' : '添加用户失败',
            },
            async () => {
                if (existing) {
                    await api.mock.updateUser(existing.uin, value.patch);
                } else {
                    await api.mock.addUser(value.create);
                }

                await refresh();
            },
        );

        if (result.ok) {
            flash('ok', existing ? '已保存' : `已添加 ${value.create.nickname}`);
        } else {
            throw new Error(result.error);
        }
    };

    const toggleFriend = async (user: MockUser) => {
        const adding = !user.isFriend;
        const result = await run(
            {
                title: adding ? '正在添加好友' : '正在删除好友',
                successTitle: adding ? '已添加为好友' : '已删除好友',
                successDetail: userDisplay(user),
                errorTitle: adding ? '添加好友失败' : '删除好友失败',
            },
            async () => {
                const response = adding
                    ? await api.mock.addFriend(user.uin)
                    : await api.mock.removeFriend(user.uin);
                await refresh();
                return response;
            },
        );

        if (result.ok) {
            flash(
                'ok',
                adding ? `${userDisplay(user)} 已是好友` : `${userDisplay(user)} 已不是好友`,
            );
        }
    };

    const removeUser = async (user: MockUser) => {
        const result = await run(
            {
                title: '正在删除用户',
                successTitle: '用户已删除',
                successDetail: userDisplay(user),
                errorTitle: '删除用户失败',
            },
            async () => {
                await api.mock.removeUser(user.uin);
                await refresh();
            },
        );

        if (!result.ok) {
            // The dialog keeps the reason (e.g. the user still owns a group) visible.
            throw new Error(result.error);
        }

        flash('ok', `已删除 ${userDisplay(user)}`);
    };

    const generate = async (value: GenerateFormValue) => {
        const result = await run(
            {
                title: `正在生成 ${value.count} 个用户`,
                successTitle: '用户已生成',
                successDetail: (response) => describeGenerated(response.users),
                errorTitle: '生成用户失败',
            },
            async () => {
                const response = await api.mock.generateUsers(value);
                await refresh();
                return response;
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }

        flash('ok', describeGenerated(result.value.users));
    };

    return (
        <Card>
            <CardHeader className="gap-1">
                <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                    <span>用户与好友</span>
                    <span className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => setGenerating(true)}>
                            <Sparkles className="size-3.5" /> 批量生成
                        </Button>
                        <Button
                            size="sm"
                            onClick={() => {
                                setEditor({ user: null });
                            }}
                        >
                            <Plus className="size-3.5" /> 添加用户
                        </Button>
                    </span>
                </CardTitle>
                <CardDescription className="text-[12px] leading-relaxed">
                    {`共 ${users.length} 个用户，其中 ${users.filter((user) => user.isFriend).length} 个是 bot 的好友。以虚拟用户身份发起好友申请后，bot 会收到 friend_request 事件。`}
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <Input
                        type="search"
                        value={query}
                        aria-label="搜索用户"
                        placeholder="搜索昵称、备注或 QQ 号…"
                        className="w-full sm:w-72"
                        onChange={(event) => setQuery(event.target.value)}
                    />
                    <span className="text-xs text-muted-foreground tabular-nums">
                        {`匹配 ${matches.length} 个${matches.length > ROW_LIMIT ? `，仅显示前 ${ROW_LIMIT} 个，请缩小范围` : ''}`}
                    </span>
                    <FlashText msg={msg} />
                </div>

                {visible.length === 0 ? (
                    <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                        {users.length === 0 ? '还没有用户。' : '没有匹配的用户。'}
                    </p>
                ) : (
                    <div className="overflow-x-auto rounded-lg border border-border/60">
                        <table className="w-full min-w-[720px] text-sm">
                            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                                <tr>
                                    <th className="px-3 py-2 font-medium">用户</th>
                                    <th className="px-3 py-2 font-medium">备注</th>
                                    <th className="px-3 py-2 font-medium">资料</th>
                                    <th className="px-3 py-2 font-medium">群</th>
                                    <th className="px-3 py-2 font-medium">身份</th>
                                    <th className="px-3 py-2 text-right font-medium">操作</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visible.map((user) => {
                                    const groupCount = memberships.get(user.uin) ?? 0;

                                    return (
                                        <tr
                                            key={user.uin}
                                            data-user-uin={user.uin}
                                            className="border-t border-border/60 align-middle"
                                        >
                                            <td className="px-3 py-2">
                                                <div className="flex min-w-0 items-center gap-2">
                                                    <img
                                                        src={mockAvatarUrl(user.uin)}
                                                        alt=""
                                                        aria-hidden="true"
                                                        className="size-8 shrink-0 rounded-full"
                                                    />
                                                    <div className="min-w-0">
                                                        <div className="truncate font-medium">
                                                            {user.nickname}
                                                        </div>
                                                        <div className="font-mono text-xs text-muted-foreground tabular-nums">
                                                            {user.uin}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td
                                                className="max-w-[160px] truncate px-3 py-2"
                                                title={user.remark}
                                            >
                                                {user.remark || (
                                                    <span className="text-muted-foreground">—</span>
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                                                {SEX_LABELS[user.sex]}
                                                {user.age ? ` · ${user.age} 岁` : ''} · Lv.
                                                {user.level}
                                            </td>
                                            <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums">
                                                {groupCount > 0 ? (
                                                    `${groupCount} 个群`
                                                ) : (
                                                    <span className="text-muted-foreground">—</span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2">
                                                <div className="flex flex-wrap gap-1">
                                                    {user.isBot && (
                                                        <Badge
                                                            className="font-normal"
                                                            data-badge="bot"
                                                        >
                                                            bot
                                                        </Badge>
                                                    )}
                                                    {user.isFriend && (
                                                        <Badge
                                                            variant="success"
                                                            className="font-normal"
                                                            data-badge="friend"
                                                        >
                                                            好友
                                                        </Badge>
                                                    )}
                                                    {owners.has(user.uin) && (
                                                        <Badge
                                                            variant="warning"
                                                            className="font-normal"
                                                            data-badge="owner"
                                                        >
                                                            群主
                                                        </Badge>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-3 py-2">
                                                <div className="flex items-center justify-end gap-1">
                                                    <Button
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        aria-label={`编辑 ${user.nickname}`}
                                                        title="编辑"
                                                        className="text-muted-foreground hover:text-foreground"
                                                        onClick={() => setEditor({ user })}
                                                    >
                                                        <Pencil className="size-4" />
                                                    </Button>
                                                    {!user.isBot && (
                                                        <>
                                                            <Button
                                                                variant="ghost"
                                                                size="icon-sm"
                                                                disabled={busy}
                                                                aria-label={
                                                                    user.isFriend
                                                                        ? `删除好友 ${user.nickname}`
                                                                        : `添加好友 ${user.nickname}`
                                                                }
                                                                title={
                                                                    user.isFriend
                                                                        ? '删除好友'
                                                                        : '添加为好友'
                                                                }
                                                                className="text-muted-foreground hover:text-foreground"
                                                                onClick={() =>
                                                                    void toggleFriend(user)
                                                                }
                                                            >
                                                                {user.isFriend ? (
                                                                    <UserMinus className="size-4" />
                                                                ) : (
                                                                    <UserPlus className="size-4" />
                                                                )}
                                                            </Button>
                                                            {!user.isFriend && (
                                                                <Button
                                                                    variant="ghost"
                                                                    size="icon-sm"
                                                                    aria-label={`以 ${user.nickname} 的身份发起好友申请`}
                                                                    title="发起好友申请"
                                                                    className="text-muted-foreground hover:text-foreground"
                                                                    onClick={() =>
                                                                        setRequestFor(user)
                                                                    }
                                                                >
                                                                    <Send className="size-4" />
                                                                </Button>
                                                            )}
                                                        </>
                                                    )}
                                                    {!user.isBot && (
                                                        <Button
                                                            variant="ghost"
                                                            size="icon-sm"
                                                            aria-label={`删除用户 ${user.nickname}`}
                                                            title="删除用户"
                                                            className="text-muted-foreground hover:text-destructive"
                                                            onClick={() => {
                                                                clearError();
                                                                setPendingDelete(user);
                                                            }}
                                                        >
                                                            <Trash2 className="size-4" />
                                                        </Button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                <InlineError error={error} />
            </CardContent>

            {editor && (
                <UserFormDialog
                    user={editor.user}
                    existingUins={new Set(users.map((user) => user.uin))}
                    onClose={() => setEditor(null)}
                    onSubmit={saveUser}
                />
            )}
            {generating && (
                <GenerateUsersDialog onClose={() => setGenerating(false)} onSubmit={generate} />
            )}
            {requestFor && (
                <RequestDialog
                    kind="friend"
                    users={users}
                    groups={groups}
                    botUin={botUin}
                    store={store}
                    fromUin={requestFor.uin}
                    onClose={() => setRequestFor(null)}
                />
            )}
            <ConfirmDialog
                open={pendingDelete !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setPendingDelete(null);
                        clearError();
                    }
                }}
                title="删除用户"
                description={
                    pendingDelete && (
                        <>
                            {'将删除 '}
                            <b>{userDisplay(pendingDelete)}</b>
                            {`（${pendingDelete.uin}）。该用户在所有群里的成员身份会一并移除，其发过的消息保留。此操作不可撤销。`}
                        </>
                    )
                }
                confirmText="删除"
                destructive
                onConfirm={async () => {
                    if (pendingDelete) {
                        await removeUser(pendingDelete);
                    }
                }}
            />
        </Card>
    );
}
