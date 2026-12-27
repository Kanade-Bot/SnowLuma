import { useState, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { MockStore } from '@/hooks/use-mock-data';
import {
    formatMockDateTime,
    mockAvatarUrl,
    type MockBotStatus,
    type MockStatus,
    type MockUser,
} from '@/lib/api/mock-types';
import { InlineError } from './mock-ui';
import { SEX_LABELS } from './shared';
import { UserFormDialog } from './user-form-dialog';
import { useMockAction } from './use-mock-action';
import type { UserFormValue } from './user-form';

interface BotAccountCardProps {
    bot: MockUser;
    statusInfo: MockStatus | null;
    botStatus: MockBotStatus | undefined;
    online: boolean;
    store: Pick<MockStore, 'refreshWorld'>;
}

/** The bot as the mock world sees it: identity, recorded status and world counts. */
export function BotAccountCard({ bot, statusInfo, botStatus, online, store }: BotAccountCardProps) {
    const { api, run, busy, error } = useMockAction();
    const [editing, setEditing] = useState(false);
    const counts = statusInfo?.counts;

    const save = async (value: UserFormValue) => {
        const result = await run(
            {
                title: '正在保存 bot 资料',
                successTitle: 'bot 资料已更新',
                errorTitle: '保存 bot 资料失败',
            },
            async () => {
                await api.mock.updateUser(bot.uin, value.patch);
                await store.refreshWorld();
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }
    };

    return (
        <Card>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                <CardTitle className="flex items-center gap-3 text-[15px]">
                    <img
                        src={mockAvatarUrl(bot.uin)}
                        alt=""
                        aria-hidden="true"
                        className="size-12 rounded-xl"
                    />
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate">{bot.nickname}</span>
                            <Badge className="font-normal">bot</Badge>
                            <Badge
                                variant={online ? 'success' : 'destructive'}
                                className="font-normal"
                            >
                                {online ? 'OneBot 会话在线' : 'OneBot 会话已断开'}
                            </Badge>
                        </div>
                        <div className="mt-0.5 text-xs font-normal text-muted-foreground tabular-nums">
                            QQ {bot.uin}
                            {bot.sign && <span className="ml-2">签名：{bot.sign}</span>}
                        </div>
                    </div>
                </CardTitle>
                <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => setEditing(true)}
                >
                    <Pencil className="size-3.5" /> 编辑资料
                </Button>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
                    <Stat label="性别">{SEX_LABELS[bot.sex]}</Stat>
                    <Stat label="年龄">{bot.age ? `${bot.age} 岁` : '未设置'}</Stat>
                    <Stat label="等级">Lv.{bot.level}</Stat>
                    <Stat label="好友备注">{bot.remark || '—'}</Stat>
                </dl>

                {botStatus && (
                    <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                        <div className="mb-1 text-[11px] font-medium text-muted-foreground">
                            bot 最近设置的在线状态（set_online_status / set_input_status）
                        </div>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs tabular-nums sm:grid-cols-4">
                            <Stat label="status">{botStatus.status}</Stat>
                            <Stat label="extStatus">{botStatus.extStatus}</Stat>
                            <Stat label="batteryStatus">{botStatus.batteryStatus}</Stat>
                            <Stat label="setTime">{formatMockDateTime(botStatus.setTime)}</Stat>
                        </dl>
                    </div>
                )}

                {counts && (
                    <p className="text-xs text-muted-foreground">
                        世界：{counts.users} 个用户 · {counts.friends} 个好友 · {counts.groups} 个群
                        · {counts.messages} 条消息 · {counts.pendingRequests} 个待处理请求
                    </p>
                )}

                <InlineError error={error} />
            </CardContent>

            {editing && (
                <UserFormDialog
                    user={bot}
                    existingUins={new Set()}
                    onClose={() => setEditing(false)}
                    onSubmit={save}
                />
            )}
        </Card>
    );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex flex-col">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">{children}</dd>
        </div>
    );
}
