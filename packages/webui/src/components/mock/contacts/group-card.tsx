import { useMemo, useRef, useState } from 'react';
import {
    ArrowRightLeft,
    LogOut,
    Pencil,
    Plus,
    Send,
    Trash2,
    UserPlus,
    VolumeX,
    X,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DropdownSelect } from '@/components/ui/dropdown-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import { Input } from '@/components/ui/input';
import { Picker } from '@/components/ui/picker';
import { useFlashMessage } from '@/hooks/use-flash-message';
import type { MockStore } from '@/hooks/use-mock-data';
import {
    formatMockDateTime,
    mockAvatarUrl,
    type MockGroup,
    type MockMember,
    type MockUser,
} from '@/lib/api/mock-types';
import { GroupFormDialog, type GroupFormValue } from './group-form-dialog';
import { FlashText, InlineError } from './mock-ui';
import { MemberEditDialog } from './member-edit-dialog';
import { memberRemovalCopy, type MemberRemoval, type MemberRemovalMode } from './member-removal';
import { RequestDialog } from './request-dialog';
import {
    describeMute,
    memberDisplay,
    memberPickerOptions,
    MUTE_PERMANENT,
    ROLE_LABELS,
    userPickerOptions,
} from './shared';
import { TransferOwnerDialog } from './transfer-owner-dialog';
import type { MemberEditValue } from './member-form';
import { useMockAction } from './use-mock-action';

/** Large groups are searched, not scrolled. */
const MEMBER_ROW_LIMIT = 200;

const JOIN_OPTIONS: ReadonlyArray<{ value: 'approve' | 'invite'; label: string }> = [
    { value: 'approve', label: '审核通过加入' },
    { value: 'invite', label: '被邀请加入' },
];

function roleVariant(role: MockMember['role']): 'default' | 'secondary' | 'outline' {
    switch (role) {
        case 'owner':
            return 'default';
        case 'admin':
            return 'secondary';
        default:
            return 'outline';
    }
}

interface GroupCardProps {
    group: MockGroup;
    users: readonly MockUser[];
    botUin: number;
    store: Pick<MockStore, 'refreshWorld'>;
}

/** One group with its members; every management action names the chosen operator. */
export function GroupCard({ group, users, botUin, store }: GroupCardProps) {
    const { api, run, busy, error, clearError } = useMockAction();
    const { msg, flash, setMsg } = useFlashMessage();
    const [operatorValue, setOperatorValue] = useState('');
    const [editing, setEditing] = useState(false);
    const [transferring, setTransferring] = useState(false);
    const [inviting, setInviting] = useState(false);
    const [applying, setApplying] = useState(false);
    const [disbanding, setDisbanding] = useState(false);
    const [memberEditor, setMemberEditor] = useState<MockMember | null>(null);
    const [removal, setRemoval] = useState<MemberRemoval | null>(null);
    // The dialog is mounted before any removal is requested, so its confirm
    // callback reads the request from here rather than from the render it was built in.
    const removalRef = useRef<MemberRemoval | null>(null);
    const [memberQuery, setMemberQuery] = useState('');
    const [adding, setAdding] = useState(false);
    const [addUin, setAddUin] = useState('');
    const [joinType, setJoinType] = useState<'approve' | 'invite'>('approve');

    const bot = group.members.find((member) => member.uin === botUin);
    const canApproveJoin = bot?.role === 'owner' || bot?.role === 'admin';
    const ownerName =
        group.members.find((member) => member.uin === group.ownerUin)?.nickname ??
        String(group.ownerUin);
    const groupMeta = `群主 ${ownerName} · ${group.members.length} / ${group.memberMax} 人${
        group.createTime ? ` · 创建于 ${formatMockDateTime(group.createTime)}` : ''
    }`;
    const operatorOptions = memberPickerOptions(group.members);
    const operator = operatorOptions.some((option) => option.value === operatorValue)
        ? operatorValue
        : String(group.ownerUin);
    const operatorUin = Number(operator);
    const operatorMember = group.members.find((member) => member.uin === operatorUin);
    const operatorName = operatorMember ? memberDisplay(operatorMember) : String(operatorUin);
    const nonMembers = useMemo(
        () => users.filter((user) => !group.members.some((member) => member.uin === user.uin)),
        [users, group.members],
    );
    const addOptions = useMemo(() => userPickerOptions(nonMembers), [nonMembers]);
    const visibleMembers = useMemo(() => {
        const needle = memberQuery.trim().toLowerCase();

        if (!needle) {
            return group.members.slice(0, MEMBER_ROW_LIMIT);
        }

        return group.members
            .filter(
                (member) =>
                    member.nickname.toLowerCase().includes(needle) ||
                    member.card.toLowerCase().includes(needle) ||
                    String(member.uin).includes(needle),
            )
            .slice(0, MEMBER_ROW_LIMIT);
    }, [group.members, memberQuery]);

    const refresh = async () => {
        await store.refreshWorld();
        setMsg(null);
    };

    const saveGroup = async (value: GroupFormValue) => {
        if (value.mode === 'edit') {
            if (value.value.changed.length === 0) {
                flash('ok', '没有改动');
                return;
            }
        }

        const result = await run(
            {
                title: '正在保存群资料',
                successTitle: '群资料已保存',
                successDetail: value.mode === 'edit' ? value.value.changed.join('、') : undefined,
                errorTitle: '保存群资料失败',
            },
            async () => {
                if (value.mode === 'edit') {
                    await api.mock.updateGroup(group.groupId, {
                        ...value.value.patch,
                        operatorUin,
                    });
                    await refresh();
                }
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }
    };

    const toggleMuteAll = async (enable: boolean) => {
        const result = await run(
            {
                title: enable ? '正在开启全员禁言' : '正在关闭全员禁言',
                successTitle: enable ? '已开启全员禁言' : '已关闭全员禁言',
                successDetail: `操作者：${group.members.find((member) => member.uin === operatorUin)?.nickname ?? operatorUin}`,
                errorTitle: '全员禁言设置失败',
            },
            async () => {
                await api.mock.updateGroup(group.groupId, {
                    allMutedUntil: enable ? MUTE_PERMANENT : 0,
                    operatorUin,
                });
                await refresh();
            },
        );

        if (result.ok) {
            flash('ok', enable ? '全员禁言已开启' : '全员禁言已关闭');
        }
    };

    const saveMember = async (value: MemberEditValue) => {
        const member = memberEditor;

        if (!member) {
            return;
        }

        if (value.changed.length === 0) {
            flash('ok', '没有改动');
            return;
        }

        const result = await run(
            {
                title: '正在保存成员',
                successTitle: `${memberDisplay(member)} 已更新`,
                successDetail: value.changed.join('、'),
                errorTitle: '保存成员失败',
            },
            async () => {
                await api.mock.updateMember(group.groupId, member.uin, {
                    ...value.patch,
                    operatorUin,
                });
                await refresh();
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }
    };

    const unmute = async (member: MockMember) => {
        const result = await run(
            {
                title: '正在解除禁言',
                successTitle: `已解除 ${memberDisplay(member)} 的禁言`,
                errorTitle: '解除禁言失败',
            },
            async () => {
                await api.mock.updateMember(group.groupId, member.uin, {
                    shutUpUntil: 0,
                    operatorUin,
                });
                await refresh();
            },
        );

        if (result.ok) {
            flash('ok', `已解除 ${memberDisplay(member)} 的禁言`);
        }
    };

    const removeMember = async (member: MockMember, mode: MemberRemovalMode) => {
        const result = await run(
            {
                title: mode === 'kick' ? '正在移出成员' : '正在退出群聊',
                successTitle:
                    mode === 'kick'
                        ? `${memberDisplay(member)} 已被移出群聊`
                        : `${memberDisplay(member)} 已退出群聊`,
                errorTitle: mode === 'kick' ? '移出成员失败' : '退出群聊失败',
            },
            async () => {
                await api.mock.removeMember(
                    group.groupId,
                    member.uin,
                    mode === 'kick' ? { leaveType: 'kick', operatorUin } : { leaveType: 'leave' },
                );
                await refresh();
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }
    };

    /** Leaves and kicks both change the group and notify the bot, so both wait for the confirmation. */
    const askRemoval = (member: MockMember, mode: MemberRemovalMode) => {
        clearError();
        removalRef.current = { member, mode };
        setRemoval(removalRef.current);
    };

    const closeRemoval = () => {
        removalRef.current = null;
        setRemoval(null);
        clearError();
    };

    const addMember = async () => {
        const uin = Number(addUin);
        const result = await run(
            {
                title: '正在添加成员',
                successTitle: '成员已加入',
                successDetail:
                    addOptions.find((option) => option.value === addUin)?.label ?? addUin,
                errorTitle: '添加成员失败',
            },
            async () => {
                await api.mock.addMember(group.groupId, { uin, joinType, operatorUin });
                await refresh();
            },
        );

        if (result.ok) {
            setAdding(false);
            setAddUin('');
        }
    };

    const disband = async () => {
        const result = await run(
            {
                title: '正在解散群',
                successTitle: `群「${group.name}」已解散`,
                successDetail: `${group.members.length} 名成员都会收到 group_decrease（disband）通知`,
                errorTitle: '解散群失败',
            },
            async () => {
                await api.mock.removeGroup(group.groupId);
                await refresh();
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }
    };

    return (
        <div
            className="flex flex-col gap-4 rounded-xl border border-border/60 bg-card/40 p-4"
            data-group-id={group.groupId}
        >
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <img
                            src={mockAvatarUrl(group.groupId)}
                            alt=""
                            aria-hidden="true"
                            className="size-10 shrink-0 rounded-xl"
                        />
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate font-semibold">{group.name}</span>
                                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                    {group.groupId}
                                </span>
                                {group.allMuted && (
                                    <Badge
                                        variant="warning"
                                        className="font-normal"
                                        data-badge="mute-all"
                                    >
                                        全员禁言
                                    </Badge>
                                )}
                                {bot && (
                                    <Badge
                                        variant="secondary"
                                        className="font-normal"
                                        data-badge="bot-role"
                                    >
                                        bot 是{ROLE_LABELS[bot.role]}
                                    </Badge>
                                )}
                            </div>
                            <div className="mt-0.5 text-xs text-muted-foreground">{groupMeta}</div>
                        </div>
                    </div>
                    {group.announcement && (
                        <p
                            className="mt-2 line-clamp-2 text-xs text-muted-foreground"
                            title={group.announcement}
                        >
                            公告：{group.announcement}
                        </p>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    <label className="flex items-center gap-2 pr-2 text-xs text-muted-foreground">
                        全员禁言
                        <ToggleSwitch
                            value={group.allMuted}
                            onChange={(next) => void toggleMuteAll(next)}
                            disabled={busy}
                            ariaLabel={`${group.name} 全员禁言`}
                        />
                    </label>
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="编辑群资料"
                        title="编辑群资料"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => setEditing(true)}
                    >
                        <Pencil className="size-4" />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="转让群主"
                        title="转让群主"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => setTransferring(true)}
                    >
                        <ArrowRightLeft className="size-4" />
                    </Button>
                    {!bot && (
                        <Button variant="outline" size="sm" onClick={() => setInviting(true)}>
                            <Send className="size-3.5" /> 邀请 bot 入群
                        </Button>
                    )}
                    {canApproveJoin && (
                        <Button variant="outline" size="sm" onClick={() => setApplying(true)}>
                            <UserPlus className="size-3.5" /> 发起入群申请
                        </Button>
                    )}
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="解散群"
                        title="解散群"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => {
                            clearError();
                            setDisbanding(true);
                        }}
                    >
                        <Trash2 className="size-4" />
                    </Button>
                </div>
            </div>

            <div className="flex flex-wrap items-end gap-3 border-t border-border/60 pt-3">
                <div className="w-full min-w-0 sm:w-64">
                    <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                        操作者
                    </span>
                    <Picker
                        value={operator}
                        onChange={setOperatorValue}
                        options={operatorOptions}
                        ariaLabel="选择操作者"
                        placeholder="选择操作者…"
                    />
                </div>
                <p className="min-w-[200px] flex-1 text-[11px] leading-relaxed text-muted-foreground">
                    默认群主。禁言、改名片、设管理、踢人等操作都会以这个成员的身份执行，bot
                    收到的通知里显示的就是这个人。
                </p>
            </div>

            <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">成员</span>
                    <div className="flex flex-wrap items-center gap-2">
                        <Input
                            type="search"
                            value={memberQuery}
                            aria-label="搜索成员"
                            placeholder="搜索成员…"
                            className="w-44"
                            onChange={(event) => setMemberQuery(event.target.value)}
                        />
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setAdding((current) => !current)}
                        >
                            <Plus className="size-3.5" /> 添加成员
                        </Button>
                        <FlashText msg={msg} />
                    </div>
                </div>

                {adding && (
                    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-dashed border-border p-3">
                        <div className="w-full min-w-0 sm:w-64">
                            <Picker
                                value={addUin}
                                onChange={setAddUin}
                                options={addOptions}
                                ariaLabel="选择要添加的用户"
                                placeholder="选择用户…"
                                validateRaw={(raw) => /^\d{5,10}$/.test(raw)}
                            />
                        </div>
                        <div className="w-44">
                            <DropdownSelect
                                value={joinType}
                                options={JOIN_OPTIONS}
                                onChange={setJoinType}
                                ariaLabel="加入方式"
                            />
                        </div>
                        <Button
                            size="sm"
                            disabled={busy || addUin === ''}
                            onClick={() => void addMember()}
                        >
                            {busy ? '添加中…' : '添加'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setAdding(false)}>
                            <X className="size-4" /> 取消
                        </Button>
                        {nonMembers.length === 0 && <InlineError error="所有用户都已是该群成员" />}
                    </div>
                )}

                {visibleMembers.length === 0 ? (
                    <p className="text-xs text-muted-foreground">没有匹配的成员。</p>
                ) : (
                    <div className="overflow-x-auto rounded-lg border border-border/60">
                        <table className="w-full min-w-[760px] text-sm">
                            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                                <tr>
                                    <th className="px-3 py-2 font-medium">成员</th>
                                    <th className="px-3 py-2 font-medium">角色</th>
                                    <th className="px-3 py-2 font-medium">群名片</th>
                                    <th className="px-3 py-2 font-medium">头衔</th>
                                    <th className="px-3 py-2 font-medium">加入时间</th>
                                    <th className="px-3 py-2 font-medium">禁言</th>
                                    <th className="px-3 py-2 text-right font-medium">操作</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleMembers.map((member) => (
                                    <tr
                                        key={member.uin}
                                        data-member-uin={member.uin}
                                        className="border-t border-border/60 align-middle"
                                    >
                                        <td className="px-3 py-2">
                                            <div className="flex min-w-0 items-center gap-2">
                                                <img
                                                    src={mockAvatarUrl(member.uin)}
                                                    alt=""
                                                    aria-hidden="true"
                                                    className="size-7 shrink-0 rounded-full"
                                                />
                                                <div className="min-w-0">
                                                    <div className="truncate">
                                                        {member.card || member.nickname}
                                                    </div>
                                                    <div className="font-mono text-xs text-muted-foreground tabular-nums">
                                                        {member.uin}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-3 py-2">
                                            <Badge
                                                variant={roleVariant(member.role)}
                                                className="font-normal"
                                            >
                                                {ROLE_LABELS[member.role]}
                                            </Badge>
                                        </td>
                                        <td className="max-w-[140px] truncate px-3 py-2">
                                            {member.card || (
                                                <span className="text-muted-foreground">—</span>
                                            )}
                                        </td>
                                        <td className="max-w-[120px] truncate px-3 py-2">
                                            {member.title || (
                                                <span className="text-muted-foreground">—</span>
                                            )}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground tabular-nums">
                                            {formatMockDateTime(member.joinTime)}
                                        </td>
                                        <td className="px-3 py-2 text-xs">
                                            {member.muted ? (
                                                <span className="inline-flex items-center gap-1.5 text-destructive">
                                                    {describeMute(member.shutUpUntil)}
                                                    <Button
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        disabled={busy}
                                                        aria-label={`解除 ${memberDisplay(member)} 的禁言`}
                                                        title="解除禁言"
                                                        onClick={() => void unmute(member)}
                                                    >
                                                        <VolumeX className="size-4" />
                                                    </Button>
                                                </span>
                                            ) : (
                                                <span className="text-muted-foreground">—</span>
                                            )}
                                        </td>
                                        <td className="px-3 py-2">
                                            <div className="flex items-center justify-end gap-1">
                                                <Button
                                                    variant="ghost"
                                                    size="icon-sm"
                                                    aria-label={`编辑成员 ${memberDisplay(member)}`}
                                                    title="编辑成员"
                                                    className="text-muted-foreground hover:text-foreground"
                                                    onClick={() => setMemberEditor(member)}
                                                >
                                                    <Pencil className="size-4" />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon-sm"
                                                    aria-label={`${memberDisplay(member)} 退群`}
                                                    title="退群"
                                                    className="text-muted-foreground hover:text-foreground"
                                                    onClick={() => askRemoval(member, 'leave')}
                                                >
                                                    <LogOut className="size-4" />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon-sm"
                                                    aria-label={`踢出 ${memberDisplay(member)}`}
                                                    title="踢出群"
                                                    className="text-muted-foreground hover:text-destructive"
                                                    onClick={() => askRemoval(member, 'kick')}
                                                >
                                                    <Trash2 className="size-4" />
                                                </Button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                {group.members.length > MEMBER_ROW_LIMIT && !memberQuery && (
                    <p className="text-[11px] text-muted-foreground">
                        仅显示前 {MEMBER_ROW_LIMIT} 名成员，请用搜索缩小范围。
                    </p>
                )}
            </div>

            <InlineError error={error} />

            {editing && (
                <GroupFormDialog
                    group={group}
                    users={users}
                    onClose={() => setEditing(false)}
                    onSubmit={saveGroup}
                />
            )}
            {transferring && (
                <TransferOwnerDialog
                    groupId={group.groupId}
                    members={group.members}
                    store={store}
                    onClose={() => setTransferring(false)}
                />
            )}
            {inviting && (
                <RequestDialog
                    kind="invite"
                    users={users}
                    groups={[group]}
                    botUin={botUin}
                    store={store}
                    groupId={group.groupId}
                    onClose={() => setInviting(false)}
                />
            )}
            {applying && (
                <RequestDialog
                    kind="add"
                    users={users}
                    groups={[group]}
                    botUin={botUin}
                    store={store}
                    groupId={group.groupId}
                    onClose={() => setApplying(false)}
                />
            )}
            {memberEditor && (
                <MemberEditDialog
                    member={memberEditor}
                    onClose={() => setMemberEditor(null)}
                    onSubmit={saveMember}
                />
            )}

            <ConfirmDialog
                open={removal !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        closeRemoval();
                    }
                }}
                {...memberRemovalCopy(removal, group.name, operatorName)}
                destructive
                onConfirm={async () => {
                    const pending = removalRef.current;

                    if (pending) {
                        await removeMember(pending.member, pending.mode);
                    }
                }}
            />
            <ConfirmDialog
                open={disbanding}
                onOpenChange={(open) => {
                    setDisbanding(open);

                    if (!open) {
                        clearError();
                    }
                }}
                title={`解散群「${group.name}」`}
                description={`${group.members.length} 名成员都会收到 group_decrease（disband）通知，之后不能再向这个群发消息。`}
                confirmText="解散"
                destructive
                onConfirm={disband}
            />
        </div>
    );
}
