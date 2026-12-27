import { CircleExclamationPoint, RefreshCw } from 'lucide-react';
import { useMockWorkspace } from '@/components/mock/mock-shell';
import { BotAccountCard } from '@/components/mock/contacts/bot-account-card';
import { GroupsSection } from '@/components/mock/contacts/groups-section';
import { RequestsSection } from '@/components/mock/contacts/requests-section';
import { UsersSection } from '@/components/mock/contacts/users-section';
import { WorldDataSection } from '@/components/mock/contacts/world-data-section';
import { Button } from '@/components/ui/button';
import { SkeletonSwap } from '@/components/interior/skeleton-swap';
import { useMockData } from '@/hooks/use-mock-data';

/** `/mock/contacts`: the bot account, every user, group and request, plus the whole-world file operations. */
export function MockContactsPage() {
    const store = useMockWorkspace();
    const data = useMockData(store);
    const { world } = data;

    if (!world) {
        const failed = data.error !== null;

        return (
            <SkeletonSwap
                ready={failed}
                lines={8}
                lineHeight={28}
                reserve={260}
                label="通讯录"
                className={failed ? 'skeleton-swap-fluid' : 'w-full'}
            >
                {failed ? (
                    <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
                    >
                        <span className="flex items-center gap-2">
                            <CircleExclamationPoint className="size-4 shrink-0" />
                            加载 mock 世界失败：{data.error}
                        </span>
                        <Button variant="outline" size="sm" onClick={() => void store.refreshAll()}>
                            <RefreshCw className="size-4" /> 重试
                        </Button>
                    </div>
                ) : null}
            </SkeletonSwap>
        );
    }

    const bot = world.users.find((user) => user.uin === world.botUin) ?? null;
    const online = data.statusInfo?.online ?? world.online;

    return (
        <div className="flex flex-col gap-5">
            {bot ? (
                <BotAccountCard
                    bot={bot}
                    statusInfo={data.statusInfo}
                    botStatus={world.botStatus}
                    online={online}
                    store={store}
                />
            ) : (
                <p
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
                >
                    世界数据里没有 QQ 号为 {world.botUin} 的 bot 账号，无法显示账号卡片。
                </p>
            )}
            <UsersSection world={world} store={store} />
            <GroupsSection world={world} store={store} />
            <WorldDataSection store={store} worldVersion={world.version} />
            <RequestsSection world={world} store={store} />
        </div>
    );
}
