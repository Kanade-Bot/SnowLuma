import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { Modal } from '@/components/interior/modal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { MockStore } from '@/hooks/use-mock-data';
import {
    formatMockDateTime,
    mockAvatarUrl,
    type MockGroup,
    type MockRequest,
    type MockRequestStatus,
    type MockRequestType,
} from '@/lib/api/mock-types';
import { FlagChip, InlineError } from './mock-ui';
import { useMockAction } from './use-mock-action';

const TYPE_LABELS: Record<MockRequestType, string> = {
    friend: '好友申请',
    group_add: '入群申请',
    group_invite: '邀请 bot 入群',
};

const STATUS_LABELS: Record<MockRequestStatus, string> = {
    pending: '待处理',
    approved: '已通过',
    rejected: '已拒绝',
};

export function requestTypeLabel(type: MockRequestType): string {
    return TYPE_LABELS[type];
}

export function requestStatusLabel(status: MockRequestStatus): string {
    return STATUS_LABELS[status];
}

export function requestStatusVariant(
    status: MockRequestStatus,
): 'default' | 'success' | 'destructive' {
    switch (status) {
        case 'approved':
            return 'success';
        case 'rejected':
            return 'destructive';
        default:
            return 'default';
    }
}

export function requestResolverLabel(resolvedBy: MockRequest['resolvedBy']): string {
    switch (resolvedBy) {
        case 'bot':
            return '由 bot 处理';
        case 'tester':
            return '由测试者处理';
        default:
            return '';
    }
}

/** Actionable first, newest first within each group. */
export function sortRequests(requests: readonly MockRequest[]): MockRequest[] {
    return [...requests].sort((a, b) => {
        const rankA = a.status === 'pending' ? 0 : 1;
        const rankB = b.status === 'pending' ? 0 : 1;

        if (rankA !== rankB) {
            return rankA - rankB;
        }

        return b.time - a.time || b.sequence - a.sequence;
    });
}

interface MockRequestListProps {
    requests: readonly MockRequest[];
    groups: readonly MockGroup[];
    store: Pick<MockStore, 'refreshWorld'>;
    emptyText?: string;
}

/** Every request in the world with the tester's approve / reject controls. */
export function MockRequestList({
    requests,
    groups,
    store,
    emptyText = '暂无请求',
}: MockRequestListProps) {
    const sorted = sortRequests(requests);

    if (sorted.length === 0) {
        return <p className="text-sm text-muted-foreground">{emptyText}</p>;
    }

    return (
        <ul className="flex flex-col gap-2">
            {sorted.map((request) => (
                <RequestRow key={request.flag} request={request} groups={groups} store={store} />
            ))}
        </ul>
    );
}

interface RequestRowProps {
    request: MockRequest;
    groups: readonly MockGroup[];
    store: Pick<MockStore, 'refreshWorld'>;
}

function RequestRow({ request, groups, store }: RequestRowProps) {
    const { api, run, busy, error, clearError } = useMockAction();
    const group =
        request.groupId === undefined
            ? undefined
            : groups.find((entry) => entry.groupId === request.groupId);
    const resolver = requestResolverLabel(request.resolvedBy);

    const resolve = async (approve: boolean, reason?: string) => {
        await run(
            {
                title: approve ? '正在通过请求' : '正在拒绝请求',
                successTitle: approve ? '请求已通过' : '请求已拒绝',
                successDetail:
                    approve && request.type === 'friend'
                        ? `${request.fromNickname} 已成为 bot 的好友`
                        : undefined,
                errorTitle: approve ? '通过请求失败' : '拒绝请求失败',
            },
            async () => {
                await api.mock.resolveRequest(request.flag, {
                    approve,
                    ...(reason ? { reason } : {}),
                });
                await store.refreshWorld();
            },
        );
    };

    return (
        <li
            className="flex flex-col gap-3 rounded-lg border border-border/60 bg-card/40 p-3.5"
            data-request-status={request.status}
            data-request-resolved-by={request.resolvedBy}
        >
            <div className="flex flex-wrap items-start gap-3">
                <img
                    src={mockAvatarUrl(request.fromUin)}
                    alt=""
                    aria-hidden="true"
                    className="size-9 shrink-0 rounded-full"
                />
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{request.fromNickname}</span>
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            {request.fromUin}
                        </span>
                        <Badge variant="outline" className="font-normal">
                            {requestTypeLabel(request.type)}
                        </Badge>
                        <Badge
                            variant={requestStatusVariant(request.status)}
                            className="font-normal"
                        >
                            {requestStatusLabel(request.status)}
                        </Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                        {group && (
                            <span>
                                群：{group.name}（{group.groupId}）
                            </span>
                        )}
                        <span>{formatMockDateTime(request.time)}</span>
                    </div>
                    {request.comment && (
                        <p className="mt-1.5 whitespace-pre-wrap break-words text-sm">
                            {request.comment}
                        </p>
                    )}
                </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <FlagChip
                    label="bot 看到的 flag"
                    value={request.onebotFlag}
                    hint="bot 通过这个 flag 处理该申请（set_friend_add_request / set_group_add_request）"
                />
                <div className="flex min-w-0 flex-col gap-1 text-xs">
                    <span className="text-[11px] text-muted-foreground">处理结果</span>
                    {request.status === 'pending' ? (
                        <span className="text-muted-foreground">
                            等待处理：可以让 bot 处理，也可以由你在下方直接通过或拒绝
                        </span>
                    ) : (
                        <>
                            <span data-request-resolver="true">{resolver}</span>
                            {request.reason && (
                                <span className="break-words text-muted-foreground">
                                    原因：{request.reason}
                                </span>
                            )}
                        </>
                    )}
                </div>
            </div>

            <InlineError error={error} />

            {request.status === 'pending' && (
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void resolve(true)}
                    >
                        <Check className="size-4" /> 通过
                    </Button>
                    <RejectRequestButton
                        request={request}
                        busy={busy}
                        error={error}
                        onOpen={clearError}
                        onReject={(reason) => void resolve(false, reason)}
                    />
                    <span className="text-[11px] text-muted-foreground">
                        以测试者身份处理，不经 bot
                    </span>
                </div>
            )}
        </li>
    );
}

interface RejectRequestButtonProps {
    request: MockRequest;
    busy: boolean;
    error: string | null;
    onOpen: () => void;
    onReject: (reason: string) => void;
}

/** The 拒绝 trigger and the dialog that asks for an optional reason. */
function RejectRequestButton({ request, busy, error, onOpen, onReject }: RejectRequestButtonProps) {
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState('');

    const close = () => {
        if (!busy) {
            setOpen(false);
        }
    };

    return (
        <>
            <Button
                variant="outline"
                size="sm"
                disabled={busy}
                className="text-destructive hover:text-destructive"
                onClick={() => {
                    onOpen();
                    setReason('');
                    setOpen(true);
                }}
            >
                <X className="size-4" /> 拒绝
            </Button>
            <Modal
                open={open}
                onClose={close}
                title={`拒绝${requestTypeLabel(request.type)}`}
                description={`${request.fromNickname}（${request.fromUin}）的请求将被标记为已拒绝。`}
                closeOnBackdrop={!busy}
                closeOnEscape={!busy}
                maxWidth={480}
                footer={
                    <>
                        <Button variant="outline" disabled={busy} onClick={close}>
                            取消
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={busy}
                            onClick={() => onReject(reason.trim())}
                        >
                            {busy ? '处理中…' : '确认拒绝'}
                        </Button>
                    </>
                }
            >
                <div className="flex flex-col gap-3">
                    <label className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">
                            拒绝原因（可选）
                        </span>
                        <Textarea
                            value={reason}
                            maxLength={256}
                            rows={3}
                            placeholder="留空则不记录原因"
                            onChange={(event) => setReason(event.target.value)}
                        />
                    </label>
                    <p className="text-xs text-muted-foreground">
                        原因只记录在 mock 世界里，不会发给 bot。
                    </p>
                    <InlineError error={error} />
                </div>
            </Modal>
        </>
    );
}
