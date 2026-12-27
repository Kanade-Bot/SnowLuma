import { useState } from 'react';
import { VolumeX } from 'lucide-react';
import { Dropdown } from '@/components/interior/dropdown';
import { Modal } from '@/components/interior/modal';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Picker } from '@/components/ui/picker';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import { useApi } from '@/lib/api';
import { formatMockDateTime, mockAvatarUrl } from '@/lib/api/mock-types';
import type { MockMember, MockWorld } from '@/lib/api/mock-types';
import { findGroup, memberDisplayName, roleLabel, uinDisplayName } from './conversation';
import { useChatAction } from './use-chat-action';

/** `0xffffffff`: the backend's "never ends" mute deadline. */
const MUTE_PERMANENT = 4294967295;
const MUTE_PRESETS: ReadonlyArray<{ value: string; label: string; seconds: number }> = [
    { value: '60', label: '60 秒', seconds: 60 },
    { value: '600', label: '10 分钟', seconds: 600 },
    { value: '3600', label: '1 小时', seconds: 3600 },
    { value: '86400', label: '1 天', seconds: 86400 },
    { value: 'permanent', label: '永久', seconds: 0 },
];

/** The `shutUpUntil` the API expects for a preset: a deadline from now, or the permanent marker. */
export function muteDeadline(
    preset: string,
    nowSeconds: number = Math.floor(Date.now() / 1000),
): number {
    const chosen = MUTE_PRESETS.find((candidate) => candidate.value === preset);

    if (!chosen || chosen.seconds === 0) {
        return MUTE_PERMANENT;
    }

    return nowSeconds + chosen.seconds;
}

export function describeMute(member: Pick<MockMember, 'muted' | 'shutUpUntil'>): string | null {
    if (!member.muted) {
        return null;
    }

    return member.shutUpUntil === MUTE_PERMANENT
        ? '永久禁言'
        : `禁言至 ${formatMockDateTime(member.shutUpUntil)}`;
}

type MemberDialog =
    | { kind: 'card' | 'title'; member: MockMember }
    | { kind: 'mute'; member: MockMember }
    | { kind: 'kick' | 'leave'; member: MockMember }
    | { kind: 'kickBot' }
    | { kind: 'disband' };

type MemberAction = 'card' | 'title' | 'mute' | 'setAdmin' | 'unsetAdmin' | 'leave' | 'kick';

function memberActions(member: MockMember): Array<{ value: MemberAction; label: string }> {
    const items: Array<{ value: MemberAction; label: string }> = [
        { value: 'card', label: '改名片' },
        { value: 'title', label: '改群头衔' },
        { value: 'mute', label: member.muted ? '解除禁言' : '禁言…' },
    ];

    if (member.role !== 'owner') {
        items.push({
            value: member.role === 'admin' ? 'unsetAdmin' : 'setAdmin',
            label: member.role === 'admin' ? '取消管理' : '设为管理',
        });
    }

    items.push({ value: 'leave', label: '退群（以其身份）' });
    items.push({ value: 'kick', label: '踢出群' });
    return items;
}

type EditDialog = Extract<MemberDialog, { kind: 'card' | 'title' | 'mute' }>;
type LeaveDialog = Extract<MemberDialog, { kind: 'kick' | 'leave' }>;

const isEditDialog = (dialog: MemberDialog): dialog is EditDialog =>
    dialog.kind === 'card' || dialog.kind === 'title' || dialog.kind === 'mute';
const isLeaveDialog = (dialog: MemberDialog): dialog is LeaveDialog =>
    dialog.kind === 'kick' || dialog.kind === 'leave';

interface GroupPanelProps {
    groupId: number;
    world: MockWorld | null;
    botUin: number;
}

/**
 * Right column for a group. The tester is the god view: no action is blocked
 * locally, the operator picker only decides who the bot sees in the notice,
 * and the backend's refusal shows up in the control that caused it.
 */
export function GroupPanel({ groupId, world, botUin }: GroupPanelProps) {
    const api = useApi();
    const run = useChatAction();
    const group = findGroup(world, groupId);
    const [operator, setOperator] = useState('');
    const [announcement, setAnnouncement] = useState<string | null>(null);
    const [name, setName] = useState<string | null>(null);
    const [candidate, setCandidate] = useState('');
    const [dialog, setDialog] = useState<MemberDialog | null>(null);
    const [dialogValue, setDialogValue] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [dialogError, setDialogError] = useState<string | null>(null);

    if (!group) {
        return (
            <p className="px-1 text-sm text-muted-foreground">
                {world ? '该群已不存在。' : '群信息尚未加载。'}
            </p>
        );
    }

    const members = group.members;
    const botIsMember = members.some((member) => member.uin === botUin);
    const nonBotMembers = members.filter((member) => member.uin !== botUin);
    const operatorUin = Number(operator) || group.ownerUin || nonBotMembers[0]?.uin || botUin;
    const operatorName = uinDisplayName(world, groupId, operatorUin);

    /** The operator the bot sees for an action on `target`; never the target itself. */
    const operatorFor = (target: number) =>
        operatorUin !== target
            ? operatorUin
            : group.ownerUin !== target
              ? group.ownerUin
              : (nonBotMembers.find((member) => member.uin !== target)?.uin ?? target);

    const act = async (
        title: string,
        action: () => Promise<unknown>,
        options: { successTitle?: string; report?: (message: string) => void } = {},
    ) => {
        setBusy(true);
        const result = await run(
            {
                title,
                errorTitle: `${title}失败`,
                ...(options.successTitle ? { successTitle: options.successTitle } : {}),
            },
            action,
        );
        setBusy(false);

        if (!result.ok) {
            (options.report ?? setError)(result.error);
        }

        return result.ok;
    };

    const closeDialog = () => {
        setDialog(null);
        setDialogValue('');
        setDialogError(null);
    };

    const saveEditDialog = async () => {
        if (!dialog || !isEditDialog(dialog)) {
            return;
        }

        const { member } = dialog;
        const operatorUin = operatorFor(member.uin);
        const title =
            dialog.kind === 'card' ? '修改群名片' : dialog.kind === 'title' ? '修改群头衔' : '禁言';
        const patch =
            dialog.kind === 'card'
                ? { card: dialogValue, operatorUin }
                : dialog.kind === 'title'
                  ? { title: dialogValue, operatorUin }
                  : { shutUpUntil: muteDeadline(dialogValue), operatorUin };

        if (
            await act(title, () => api.mock.updateMember(groupId, member.uin, patch), {
                report: setDialogError,
            })
        ) {
            closeDialog();
        }
    };

    const onMemberAction = (member: MockMember, value: MemberAction) => {
        const operatorUin = operatorFor(member.uin);

        switch (value) {
            case 'card':
            case 'title':
                setDialogValue(value === 'card' ? member.card : member.title);
                setDialog({ kind: value, member });
                return;
            case 'mute':
                if (member.muted) {
                    void act('解除禁言', () =>
                        api.mock.updateMember(groupId, member.uin, { shutUpUntil: 0, operatorUin }),
                    );
                } else {
                    setDialogValue('600');
                    setDialog({ kind: 'mute', member });
                }

                return;
            case 'setAdmin':
            case 'unsetAdmin':
                void act(value === 'setAdmin' ? '设为管理' : '取消管理', () =>
                    api.mock.updateMember(groupId, member.uin, {
                        role: value === 'setAdmin' ? 'admin' : 'member',
                        operatorUin,
                    }),
                );
                return;
            case 'leave':
            case 'kick':
                setDialog({ kind: value, member });
                return;
        }
    };

    const candidates = (world?.users ?? []).filter(
        (user) => user.uin !== botUin && !members.some((member) => member.uin === user.uin),
    );

    return (
        <div className="flex flex-col gap-4 p-3" data-group-id={group.groupId}>
            <section className="flex flex-col gap-2">
                <div className="flex items-start gap-3">
                    <img
                        src={mockAvatarUrl(group.groupId)}
                        alt=""
                        aria-hidden="true"
                        className="media-outline size-12 shrink-0 rounded-lg"
                    />
                    <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-foreground">
                            {group.name}
                        </h3>
                        <div className="font-mono text-xs text-muted-foreground tabular-nums">
                            {group.groupId}
                        </div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                            {members.length} 人
                        </div>
                    </div>
                </div>
                {!botIsMember && (
                    <p className="rounded-lg bg-warning/10 px-2.5 py-1.5 text-xs text-warning-foreground">
                        bot 不在群里，发到群里的消息不会送达。
                    </p>
                )}
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">全员禁言</span>
                    <ToggleSwitch
                        value={group.allMuted}
                        ariaLabel="全员禁言"
                        disabled={busy}
                        onChange={(next) =>
                            void act('全员禁言', () =>
                                api.mock.updateGroup(groupId, {
                                    allMutedUntil: next ? MUTE_PERMANENT : 0,
                                    operatorUin,
                                }),
                            )
                        }
                    />
                </div>
            </section>

            <Field
                label="群名"
                value={name ?? group.name}
                onChange={setName}
                onSave={() =>
                    void act('修改群名', () =>
                        api.mock.updateGroup(groupId, {
                            name: (name ?? group.name).trim(),
                            operatorUin,
                        }),
                    )
                }
                busy={busy}
                maxLength={64}
            />
            <Field
                label="公告"
                value={announcement ?? group.announcement}
                onChange={setAnnouncement}
                multiline
                onSave={() =>
                    void act('修改公告', () =>
                        api.mock.updateGroup(groupId, {
                            announcement: announcement ?? group.announcement,
                        }),
                    )
                }
                busy={busy}
            />

            <section className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">操作者</span>
                <Dropdown
                    label="操作者"
                    value={String(operatorUin)}
                    onChange={setOperator}
                    items={members.map((member) => ({
                        value: String(member.uin),
                        label: `${memberDisplayName(member)}${member.uin === botUin ? '（bot）' : ''}`,
                        hint: roleLabel(member.role),
                    }))}
                    className="w-full"
                />
                <span className="text-xs text-muted-foreground">
                    操作者决定 bot 在事件里看到的 operator；默认群主。
                </span>
            </section>

            <section className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">邀请 / 添加成员</span>
                <Picker
                    ariaLabel="选择要加入的用户"
                    value={candidate}
                    onChange={setCandidate}
                    options={candidates.map((user) => ({
                        value: String(user.uin),
                        label: user.nickname || String(user.uin),
                        sub: String(user.uin),
                        avatar: mockAvatarUrl(user.uin),
                    }))}
                    placeholder="选择不在群里的用户…"
                    validateRaw={(raw) => /^\d{5,10}$/.test(raw)}
                />
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || !candidate}
                        onClick={() =>
                            void act('邀请入群', () =>
                                api.mock.addMember(groupId, {
                                    uin: Number(candidate),
                                    joinType: 'invite',
                                    operatorUin,
                                }),
                            )
                        }
                    >
                        邀请入群
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || !candidate}
                        onClick={() =>
                            void act('加入群聊', () =>
                                api.mock.addMember(groupId, {
                                    uin: Number(candidate),
                                    joinType: 'approve',
                                    operatorUin,
                                }),
                            )
                        }
                    >
                        主动加群（已审核）
                    </Button>
                </div>
            </section>

            <section className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">成员</span>
                <ul className="flex flex-col gap-1">
                    {members.map((member) => {
                        const mute = describeMute(member);

                        return (
                            <li
                                key={member.uin}
                                data-member-uin={member.uin}
                                className="flex items-center gap-2 rounded-lg border border-border/50 px-2 py-1.5"
                            >
                                <img
                                    src={mockAvatarUrl(member.uin)}
                                    alt=""
                                    aria-hidden="true"
                                    className="media-outline size-7 shrink-0 rounded-full"
                                />
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1">
                                        <span className="truncate text-sm text-foreground">
                                            {memberDisplayName(member)}
                                        </span>
                                        <span className="rounded bg-secondary px-1 text-micro text-secondary-foreground">
                                            {roleLabel(member.role)}
                                        </span>
                                        {member.uin === botUin && (
                                            <span className="rounded bg-primary/15 px-1 text-micro text-primary">
                                                bot
                                            </span>
                                        )}
                                    </div>
                                    <div className="font-mono text-micro text-muted-foreground tabular-nums">
                                        {member.uin}
                                    </div>
                                    {(member.title || mute) && (
                                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                            {member.title && (
                                                <span className="rounded border border-border/60 px-1">
                                                    {member.title}
                                                </span>
                                            )}
                                            {mute && (
                                                <span className="inline-flex items-center gap-0.5 text-destructive">
                                                    <VolumeX
                                                        className="size-3"
                                                        aria-hidden="true"
                                                    />
                                                    {mute}
                                                </span>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <Dropdown
                                    label={`${memberDisplayName(member)} 的操作`}
                                    placeholder="操作…"
                                    items={memberActions(member).map((item) => ({
                                        value: item.value,
                                        label: item.label,
                                    }))}
                                    onChange={(value) =>
                                        onMemberAction(member, value as MemberAction)
                                    }
                                    disabled={busy}
                                    className="shrink-0 [&>button]:h-8 [&>button]:px-2 [&>button]:text-xs"
                                />
                            </li>
                        );
                    })}
                </ul>
            </section>

            <section className="flex flex-col gap-2 border-t border-border/60 pt-3">
                <span className="text-xs font-medium text-muted-foreground">危险操作</span>
                <div className="flex flex-wrap gap-2">
                    {botIsMember && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="text-destructive"
                            disabled={busy}
                            onClick={() => setDialog({ kind: 'kickBot' })}
                        >
                            把 bot 踢出群
                        </Button>
                    )}
                    <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={busy}
                        onClick={() => setDialog({ kind: 'disband' })}
                    >
                        解散群
                    </Button>
                </div>
            </section>

            {error && (
                <p
                    role="alert"
                    className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                    {error}
                </p>
            )}

            <Modal
                open={dialog !== null && isEditDialog(dialog)}
                onClose={closeDialog}
                title={
                    dialog?.kind === 'card'
                        ? '修改群名片'
                        : dialog?.kind === 'title'
                          ? '修改群头衔'
                          : '禁言'
                }
                footer={
                    <>
                        <Button type="button" variant="outline" onClick={closeDialog}>
                            取消
                        </Button>
                        <Button type="button" disabled={busy} onClick={() => void saveEditDialog()}>
                            {busy ? '处理中…' : '保存'}
                        </Button>
                    </>
                }
            >
                <div className="flex flex-col gap-3">
                    {dialog?.kind === 'mute' ? (
                        <Dropdown
                            label="禁言时长"
                            value={dialogValue}
                            onChange={setDialogValue}
                            items={MUTE_PRESETS.map((preset) => ({
                                value: preset.value,
                                label: preset.label,
                            }))}
                            className="w-full"
                        />
                    ) : (
                        <label className="flex flex-col gap-1.5">
                            <span className="text-xs font-medium text-muted-foreground">
                                {dialog?.kind === 'card' ? '群名片' : '群头衔'}
                            </span>
                            <Input
                                value={dialogValue}
                                maxLength={dialog?.kind === 'card' ? 64 : 18}
                                onChange={(event) => setDialogValue(event.target.value)}
                                placeholder={
                                    dialog?.kind === 'card'
                                        ? '留空表示不设置名片'
                                        : '留空表示取消头衔'
                                }
                            />
                        </label>
                    )}
                    {dialog && 'member' in dialog && (
                        <p className="text-xs text-muted-foreground">
                            以{' '}
                            {operatorFor(dialog.member.uin) === operatorUin
                                ? operatorName
                                : uinDisplayName(
                                      world,
                                      groupId,
                                      operatorFor(dialog.member.uin),
                                  )}{' '}
                            的身份操作 {memberDisplayName(dialog.member)}。
                        </p>
                    )}
                    {dialogError && (
                        <p
                            role="alert"
                            className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
                        >
                            {dialogError}
                        </p>
                    )}
                </div>
            </Modal>

            <ConfirmDialog
                open={dialog !== null && isLeaveDialog(dialog)}
                onOpenChange={(open) => {
                    if (!open) {
                        closeDialog();
                    }
                }}
                title={dialog?.kind === 'kick' ? '踢出群' : '退群'}
                description={
                    dialog && isLeaveDialog(dialog)
                        ? dialog.kind === 'kick'
                            ? `${uinDisplayName(world, groupId, dialog.member.uin)} 会被 ${uinDisplayName(world, groupId, operatorFor(dialog.member.uin))} 踢出，bot 收到 group_decrease（kick）事件。`
                            : `${uinDisplayName(world, groupId, dialog.member.uin)} 主动退出群聊，bot 收到 group_decrease（leave）事件。`
                        : ''
                }
                confirmText={dialog?.kind === 'kick' ? '踢出' : '退群'}
                destructive
                activity={{
                    title: dialog?.kind === 'kick' ? '踢出群' : '退群',
                    errorTitle: '操作失败',
                }}
                onConfirm={async () => {
                    if (!dialog || !isLeaveDialog(dialog)) {
                        throw new Error('没有要操作的成员');
                    }

                    await (dialog.kind === 'kick'
                        ? api.mock.removeMember(groupId, dialog.member.uin, {
                              leaveType: 'kick',
                              operatorUin: operatorFor(dialog.member.uin),
                          })
                        : api.mock.removeMember(groupId, dialog.member.uin, {
                              leaveType: 'leave',
                          }));
                }}
            />

            <ConfirmDialog
                open={dialog?.kind === 'kickBot'}
                onOpenChange={(open) => {
                    if (!open) {
                        closeDialog();
                    }
                }}
                title="把 bot 踢出群"
                description={`bot 会被 ${operatorName} 踢出群聊，并收到 kick_me 事件；之后发到群里的消息不会送达。`}
                confirmText="踢出 bot"
                destructive
                activity={{ title: '把 bot 踢出群', errorTitle: '操作失败' }}
                onConfirm={async () => {
                    await api.mock.removeMember(groupId, botUin, {
                        leaveType: 'kick',
                        operatorUin,
                    });
                }}
            />

            <ConfirmDialog
                open={dialog?.kind === 'disband'}
                onOpenChange={(open) => {
                    if (!open) {
                        closeDialog();
                    }
                }}
                title="解散群"
                description={`「${group.name}」将被 ${operatorName} 解散，所有成员（含 bot）收到 group_decrease（disband）事件。此操作不可撤销。`}
                confirmText="解散"
                destructive
                activity={{ title: '解散群', errorTitle: '解散失败' }}
                onConfirm={async () => {
                    await api.mock.removeGroup(groupId);
                }}
            />
        </div>
    );
}

function Field({
    label,
    value,
    onChange,
    onSave,
    multiline,
    busy,
    maxLength,
}: {
    label: string;
    value: string;
    onChange: (next: string) => void;
    onSave: () => void;
    multiline?: boolean;
    busy: boolean;
    maxLength?: number;
}) {
    return (
        <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{label}</span>
            {multiline ? (
                <Textarea
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                    rows={3}
                    className="min-h-16 text-sm"
                />
            ) : (
                <Input
                    value={value}
                    maxLength={maxLength}
                    onChange={(event) => onChange(event.target.value)}
                />
            )}
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                disabled={busy}
                onClick={onSave}
            >
                保存{label}
            </Button>
        </label>
    );
}
