import { CircleExclamationPoint, RefreshCw } from 'lucide-react';
import { BoundaryCasesSection } from '@/components/mock/events/boundary-cases-section';
import { FaultsSection } from '@/components/mock/events/faults-section';
import { RequestLifecycleSection } from '@/components/mock/events/request-lifecycle-section';
import { useMockWorkspace } from '@/components/mock/mock-shell';
import { Button } from '@/components/ui/button';
import { SkeletonSwap } from '@/components/interior/skeleton-swap';
import { useMockData } from '@/hooks/use-mock-data';

/** `/mock/events`: start requests, drive the bot's lifecycle, inject faults and fire boundary-case messages. */
export function MockEventsPage() {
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
                label="事件与故障"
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

    const online = data.statusInfo?.online ?? world.online;

    return (
        <div className="flex flex-col gap-5">
            <RequestLifecycleSection world={world} online={online} store={store} />
            <FaultsSection
                faults={data.faults}
                world={world}
                store={store}
                streamStatus={data.streamStatus}
            />
            <BoundaryCasesSection world={world} conversations={data.conversations} store={store} />
        </div>
    );
}
