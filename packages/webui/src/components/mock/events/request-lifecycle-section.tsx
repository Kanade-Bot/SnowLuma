import { useState } from 'react';
import { Power, Send, Siren } from 'lucide-react';
import { SegmentedControl } from '@/components/interior/segmented-control';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Picker } from '@/components/ui/picker';
import { Textarea } from '@/components/ui/textarea';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FlagChip, InlineError } from '@/components/mock/contacts/mock-ui';
import { MockRequestList, requestTypeLabel } from '@/components/mock/contacts/request-list';
import {
    REQUEST_KIND_OPTIONS,
    isRequestKind,
    requestActorPickerOptions,
    requestGateHint,
    requestGroupPickerOptions,
    type RequestKind,
} from '@/components/mock/contacts/request-options';
import { parseUin } from '@/components/mock/contacts/shared';
import { useMockAction } from '@/components/mock/contacts/use-mock-action';
import type { MockStore } from '@/hooks/use-mock-data';
import type { MockRequest, MockWorld } from '@/lib/api/mock-types';

const DEFAULT_OFFLINE_TAG = 'MOCK_FORCE_OFFLINE';
const DEFAULT_OFFLINE_MESSAGE = 'mock：账号被强制下线';

interface RequestLifecycleSectionProps {
    world: MockWorld;
    online: boolean;
    store: Pick<MockStore, 'refreshWorld'>;
}

/** Start requests as a virtual user, push `bot_offline`, and drop or restore the OneBot session. */
export function RequestLifecycleSection({ world, online, store }: RequestLifecycleSectionProps) {
    const composer = useMockAction();
    const lifecycle = useMockAction();
    const [kind, setKind] = useState<RequestKind>('friend');
    const [fromValue, setFromValue] = useState('');
    const [groupValue, setGroupValue] = useState('');
    const [comment, setComment] = useState('');
    const [created, setCreated] = useState<MockRequest | null>(null);
    const [tag, setTag] = useState(DEFAULT_OFFLINE_TAG);
    const [message, setMessage] = useState(DEFAULT_OFFLINE_MESSAGE);
    const [confirmOffline, setConfirmOffline] = useState(false);
    const { users, groups, botUin } = world;

    const groupOptions = requestGroupPickerOptions(kind, groups, botUin);
    const pickedGroup = groupOptions.some((option) => option.value === groupValue)
        ? groupValue
        : (groupOptions[0]?.value ?? '');
    const group = groups.find((entry) => String(entry.groupId) === pickedGroup);
    const actorOptions = requestActorPickerOptions(kind, users, group);
    const pickedFrom = actorOptions.some((option) => option.value === fromValue)
        ? fromValue
        : (actorOptions[0]?.value ?? '');
    const blocked = pickedFrom === '' || (kind !== 'friend' && pickedGroup === '');
    const gateHint = requestGateHint(kind, groups, botUin);
    const kindLabel = REQUEST_KIND_OPTIONS.find((option) => option.value === kind)?.label ?? '请求';

    const submitRequest = async () => {
        const from = parseUin(pickedFrom);
        const target = kind === 'friend' ? undefined : parseUin(pickedGroup);

        if (from === null || target === null) {
            return;
        }

        const result = await composer.run(
            {
                title: `正在发起${kindLabel}`,
                successTitle: `${kindLabel}已发起`,
                successDetail: (response) => `flag：${response.request.onebotFlag}`,
                errorTitle: `${kindLabel}发起失败`,
            },
            async () => {
                const response = await composer.api.mock.createRequest({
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

    const forcedOffline = async () => {
        const trimmedTag = tag.trim();
        const trimmedMessage = message.trim();

        await lifecycle.run(
            {
                title: '正在推送 bot_offline',
                successTitle: '已推送 bot_offline（强制下线）',
                successDetail: trimmedMessage || DEFAULT_OFFLINE_MESSAGE,
                errorTitle: '推送 bot_offline 失败',
            },
            async () => {
                await lifecycle.api.mock.botOffline({
                    ...(trimmedTag ? { tag: trimmedTag } : {}),
                    ...(trimmedMessage ? { message: trimmedMessage } : {}),
                });
            },
        );
    };

    const changeSession = async (next: boolean) => {
        const result = await lifecycle.run(
            {
                title: next ? '正在恢复 OneBot 会话' : '正在断开 OneBot 会话',
                successTitle: next ? 'OneBot 会话已恢复' : 'OneBot 会话已断开',
                successDetail: (response) => (response.changed ? undefined : '会话状态没有变化'),
                errorTitle: next ? '恢复 OneBot 会话失败' : '断开 OneBot 会话失败',
            },
            async () => {
                const response = await lifecycle.api.mock.setSession({ online: next });
                await store.refreshWorld();
                return response;
            },
        );

        if (result.ok) {
            setConfirmOffline(false);
        }
    };

    return (
        <>
            <Card>
                <CardHeader className="gap-1">
                    <CardTitle className="text-[15px]">请求与 bot 生命周期</CardTitle>
                    <CardDescription className="text-[12px] leading-relaxed">
                        以虚拟用户的身份发起申请，或模拟 bot 被踢下线、OneBot 会话断开——这些都是 bot
                        平时很难主动触发的路径。
                    </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-6 lg:grid-cols-2">
                    <div className="flex min-w-0 flex-col gap-3">
                        <h3 className="text-sm font-semibold">发起请求</h3>
                        <SegmentedControl
                            label="请求类型"
                            value={kind}
                            onValueChange={(next) => {
                                if (isRequestKind(next)) {
                                    setKind(next);
                                    setCreated(null);
                                    composer.clearError();
                                }
                            }}
                            options={[...REQUEST_KIND_OPTIONS]}
                        />
                        {kind !== 'friend' && (
                            <Picker
                                value={pickedGroup}
                                onChange={setGroupValue}
                                options={groupOptions}
                                ariaLabel="选择群"
                                placeholder="选择群…"
                            />
                        )}
                        <Picker
                            value={pickedFrom}
                            onChange={setFromValue}
                            options={actorOptions}
                            ariaLabel="选择发起人"
                            placeholder="选择发起人…"
                        />
                        {blocked && <p className="text-xs text-warning">{gateHint}</p>}
                        <Textarea
                            value={comment}
                            maxLength={256}
                            rows={2}
                            aria-label="验证信息"
                            placeholder="验证信息 / 说明（可选）"
                            onChange={(event) => setComment(event.target.value)}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                disabled={composer.busy || blocked}
                                onClick={() => void submitRequest()}
                            >
                                <Send className="size-4" />{' '}
                                {composer.busy ? '发送中…' : `发起${kindLabel}`}
                            </Button>
                        </div>
                        <InlineError error={composer.error} />
                        {created && (
                            <div
                                className="flex flex-col gap-2 rounded-lg border border-border/60 bg-muted/30 p-3"
                                data-request-created={created.flag}
                            >
                                <p className="text-sm">
                                    已发起{' '}
                                    <Badge variant="outline" className="font-normal">
                                        {requestTypeLabel(created.type)}
                                    </Badge>{' '}
                                    <span className="font-medium">{created.fromNickname}</span>
                                    {created.groupName && (
                                        <span className="text-muted-foreground">
                                            {' '}
                                            · {created.groupName}
                                        </span>
                                    )}
                                </p>
                                <FlagChip
                                    label="bot 看到的 flag"
                                    value={created.onebotFlag}
                                    hint="bot 通过这个 flag 处理该申请"
                                />
                            </div>
                        )}
                    </div>

                    <div className="flex min-w-0 flex-col gap-3">
                        <h3 className="text-sm font-semibold">bot 生命周期</h3>
                        <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
                            <div className="flex flex-col">
                                <span className="text-sm">OneBot 会话</span>
                                <span className="text-[11px] text-muted-foreground">
                                    {online
                                        ? '在线：适配器正在服务，bot 保持连接'
                                        : '已断开：适配器关闭，所有 bot 连接被断开'}
                                </span>
                            </div>
                            <ToggleSwitch
                                value={online}
                                disabled={lifecycle.busy}
                                ariaLabel="OneBot 会话"
                                onChange={(next) => {
                                    lifecycle.clearError();

                                    if (next) {
                                        void changeSession(true);
                                    } else {
                                        setConfirmOffline(true);
                                    }
                                }}
                            />
                        </div>
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                            关闭会话相当于 QQ 进程消失：HTTP / WebSocket 适配器全部断开，bot
                            会掉线；重新打开后恢复。
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <label className="flex min-w-0 flex-col gap-1.5">
                                <span className="text-xs font-medium text-muted-foreground">
                                    tag
                                </span>
                                <Input
                                    value={tag}
                                    maxLength={64}
                                    aria-label="bot_offline tag"
                                    onChange={(event) => setTag(event.target.value)}
                                />
                            </label>
                            <label className="flex min-w-0 flex-col gap-1.5">
                                <span className="text-xs font-medium text-muted-foreground">
                                    message
                                </span>
                                <Input
                                    value={message}
                                    maxLength={256}
                                    aria-label="bot_offline message"
                                    onChange={(event) => setMessage(event.target.value)}
                                />
                            </label>
                        </div>
                        <div>
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={lifecycle.busy}
                                onClick={() => void forcedOffline()}
                            >
                                <Siren className="size-3.5" /> 模拟被强制下线 (bot_offline)
                            </Button>
                            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                                只向 bot 推送 bot_offline 事件，OneBot
                                服务本身继续运行；很多框架收到后会尝试重新登录。
                            </p>
                        </div>
                        <InlineError error={lifecycle.error} />
                    </div>
                </CardContent>
            </Card>

            <Card>
                <CardHeader className="gap-1">
                    <CardTitle className="flex items-center gap-2 text-[15px]">
                        <Power className="size-4 text-primary" /> 请求处理结果一览
                    </CardTitle>
                    <CardDescription className="text-[12px] leading-relaxed">
                        bot 通过 flag
                        批准或拒绝了哪些申请，一目了然；待处理的也可以在这里由你直接处理。
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <MockRequestList
                        requests={world.requests}
                        groups={groups}
                        store={store}
                        emptyText="还没有请求。"
                    />
                </CardContent>
            </Card>

            <ConfirmDialog
                open={confirmOffline}
                onOpenChange={(open) => {
                    setConfirmOffline(open);

                    if (!open) {
                        lifecycle.clearError();
                    }
                }}
                title="断开 OneBot 会话"
                description="适配器会全部关闭，所有连接着的 bot 都会被断开，直到你重新打开会话。确定要断开吗？"
                confirmText="断开会话"
                destructive
                onConfirm={() => changeSession(false)}
            />
        </>
    );
}
