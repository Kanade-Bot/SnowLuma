import { useMemo, useState } from 'react';
import { Send } from 'lucide-react';
import { Modal } from '@/components/interior/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Picker } from '@/components/ui/picker';
import type { MockStore } from '@/hooks/use-mock-data';
import type { MockGroup, MockRequest, MockUser } from '@/lib/api/mock-types';
import { parseUin } from './shared';
import { Field, FlagChip, InlineError } from './mock-ui';
import {
    REQUEST_KIND_OPTIONS,
    requestActorPickerOptions,
    requestGateHint,
    requestGroupPickerOptions,
    type RequestKind,
} from './request-options';
import { useMockAction } from './use-mock-action';

interface RequestDialogProps {
    kind: RequestKind;
    users: readonly MockUser[];
    groups: readonly MockGroup[];
    botUin: number;
    store: Pick<MockStore, 'refreshWorld'>;
    /** Fix the actor (a user row's shortcut) or the group (a group card's shortcut). */
    fromUin?: number;
    groupId?: number;
    onClose: () => void;
}

const TITLE: Record<RequestKind, string> = {
    friend: '发起好友申请',
    invite: '邀请 bot 入群',
    add: '发起入群申请',
};

const COMMENT_LABEL: Record<RequestKind, string> = {
    friend: '验证信息',
    invite: '邀请说明',
    add: '加群说明',
};

/** Creates one request as a virtual user and shows the flag the bot will receive. */
export function RequestDialog({
    kind,
    users,
    groups,
    botUin,
    store,
    fromUin,
    groupId,
    onClose,
}: RequestDialogProps) {
    const { api, run, busy, error } = useMockAction();
    const [fromValue, setFromValue] = useState('');
    const [groupValue, setGroupValue] = useState('');
    const [comment, setComment] = useState('');
    const [created, setCreated] = useState<MockRequest | null>(null);

    const groupOptions = useMemo(
        () => requestGroupPickerOptions(kind, groups, botUin),
        [kind, groups, botUin],
    );
    // A locked group or actor (a row shortcut) is used as given; a stale pick
    // falls back to the first valid option instead of being synced in an effect.
    const lockedGroup = groupId === undefined ? undefined : String(groupId);
    const pickedGroup =
        lockedGroup ??
        (groupOptions.some((option) => option.value === groupValue)
            ? groupValue
            : (groupOptions[0]?.value ?? ''));
    const group = groups.find((entry) => String(entry.groupId) === pickedGroup);
    const actorOptions = useMemo(
        () => requestActorPickerOptions(kind, users, group),
        [kind, users, group],
    );
    const lockedFrom = fromUin === undefined ? undefined : String(fromUin);
    const pickedFrom =
        lockedFrom ??
        (actorOptions.some((option) => option.value === fromValue)
            ? fromValue
            : (actorOptions[0]?.value ?? ''));
    const blocked = pickedFrom === '' || (kind !== 'friend' && pickedGroup === '');
    const groupHint =
        lockedGroup === undefined && groupOptions.length === 0
            ? requestGateHint(kind, groups, botUin)
            : undefined;
    // The group field already explains a missing group; the actor field only
    // speaks up when a group is settled (or the kind has none) and nobody can act.
    const actorHint =
        lockedFrom === undefined &&
        actorOptions.length === 0 &&
        (kind === 'friend' || pickedGroup !== '')
            ? requestGateHint(kind, groups, botUin)
            : undefined;
    const kindLabel =
        REQUEST_KIND_OPTIONS.find((option) => option.value === kind)?.label ?? TITLE[kind];

    const submit = async () => {
        const from = parseUin(pickedFrom);
        const target = kind === 'friend' ? undefined : parseUin(pickedGroup);

        if (from === null || target === null) {
            return;
        }

        const result = await run(
            {
                title: `正在发起${kindLabel}`,
                successTitle: `${kindLabel}已发起`,
                successDetail: (response) => `flag：${response.request.onebotFlag}`,
                errorTitle: `${kindLabel}发起失败`,
            },
            async () => {
                const response = await api.mock.createRequest({
                    type: kind,
                    fromUin: from,
                    ...(target !== undefined ? { groupId: target } : {}),
                    comment: comment.trim(),
                });
                await store.refreshWorld();
                return response;
            },
        );

        if (result.ok) {
            setCreated(result.value.request);
        }
    };

    return (
        <Modal
            open
            onClose={() => !busy && onClose()}
            title={TITLE[kind]}
            description={
                kind === 'friend'
                    ? '以所选用户的身份向 bot 发送好友申请；bot 会收到 friend_request 事件。'
                    : kind === 'invite'
                      ? '以群成员的身份邀请 bot 入群；bot 会收到 group_invite（subType = invite）。'
                      : '以非成员用户的身份申请加入；bot 会收到 group_invite（subType = add），只有群主或管理员能处理。'
            }
            closeOnBackdrop={!busy}
            closeOnEscape={!busy}
            maxWidth={520}
            footer={
                <>
                    <Button variant="outline" disabled={busy} onClick={onClose}>
                        {created ? '关闭' : '取消'}
                    </Button>
                    {!created && (
                        <Button disabled={busy || blocked} onClick={() => void submit()}>
                            <Send className="size-4" /> {busy ? '发送中…' : '发起'}
                        </Button>
                    )}
                </>
            }
        >
            <div className="flex flex-col gap-4">
                {created ? (
                    <>
                        <p className="text-sm">
                            {'已发起，等待处理：'}
                            <span className="ml-1 font-medium">{created.fromNickname}</span>
                            {created.groupName && (
                                <span className="text-muted-foreground">{` · ${created.groupName}`}</span>
                            )}
                        </p>
                        <FlagChip
                            label="bot 看到的 flag"
                            value={created.onebotFlag}
                            hint="bot 通过这个 flag 处理该申请；处理结果会出现在请求列表里"
                        />
                    </>
                ) : (
                    <>
                        {kind !== 'friend' && (
                            <Field
                                label="群"
                                hint={lockedGroup !== undefined ? '已由群卡片指定' : undefined}
                                error={groupHint}
                            >
                                {lockedGroup !== undefined ? (
                                    <Input
                                        readOnly
                                        value={group?.name ?? String(groupId)}
                                        aria-label="群"
                                    />
                                ) : (
                                    <Picker
                                        value={pickedGroup}
                                        onChange={setGroupValue}
                                        options={groupOptions}
                                        ariaLabel="选择群"
                                        placeholder={
                                            groupOptions.length === 0 ? '没有可选的群' : '选择群…'
                                        }
                                    />
                                )}
                            </Field>
                        )}

                        <Field
                            label={
                                kind === 'friend'
                                    ? '申请人'
                                    : kind === 'invite'
                                      ? '邀请人'
                                      : '申请人'
                            }
                            hint={
                                lockedFrom !== undefined
                                    ? '已由用户行指定'
                                    : kind === 'friend'
                                      ? '只能是还不是好友的用户'
                                      : kind === 'invite'
                                        ? '必须是该群的成员'
                                        : '必须不是该群的成员'
                            }
                            error={actorHint}
                        >
                            {lockedFrom !== undefined ? (
                                <Input
                                    readOnly
                                    value={`${users.find((user) => user.uin === fromUin)?.nickname ?? ''} (${fromUin})`}
                                    aria-label="申请人"
                                />
                            ) : (
                                <Picker
                                    value={pickedFrom}
                                    onChange={setFromValue}
                                    options={actorOptions}
                                    ariaLabel="选择用户"
                                    placeholder={
                                        actorOptions.length === 0
                                            ? '没有符合条件的用户'
                                            : '选择用户…'
                                    }
                                />
                            )}
                        </Field>

                        <Field label={COMMENT_LABEL[kind]} hint="可选，bot 会在事件里看到">
                            <Textarea
                                value={comment}
                                maxLength={256}
                                rows={2}
                                aria-label={COMMENT_LABEL[kind]}
                                placeholder={kind === 'friend' ? '我是…，请加我为好友' : undefined}
                                onChange={(event) => setComment(event.target.value)}
                            />
                        </Field>
                    </>
                )}

                <InlineError error={error} />
            </div>
        </Modal>
    );
}
