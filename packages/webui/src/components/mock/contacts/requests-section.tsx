import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import type { MockStore } from '@/hooks/use-mock-data';
import type { MockWorld } from '@/lib/api/mock-types';
import { MockRequestList } from './request-list';

/** The tester's view of every request: act here, or leave it for the bot. */
export function RequestsSection({
    world,
    store,
}: {
    world: MockWorld;
    store: Pick<MockStore, 'refreshWorld'>;
}) {
    const pending = world.requests.filter((request) => request.status === 'pending').length;

    return (
        <Card>
            <CardHeader className="gap-1">
                <CardTitle className="flex flex-wrap items-center gap-2 text-[15px]">
                    请求
                    {pending > 0 && (
                        <Badge variant="warning" className="font-normal tabular-nums">
                            {pending} 个待处理
                        </Badge>
                    )}
                </CardTitle>
                <CardDescription className="text-[12px] leading-relaxed">
                    好友申请、入群申请与邀请 bot 入群都在这里。待处理的可以留给 bot 通过 flag
                    处理，也可以由你直接通过或拒绝；处理结果会标明是谁做的。
                </CardDescription>
            </CardHeader>
            <CardContent>
                <MockRequestList
                    requests={world.requests}
                    groups={world.groups}
                    store={store}
                    emptyText="还没有请求。在用户行点「发起好友申请」，或在群卡片里邀请 bot / 发起入群申请。"
                />
            </CardContent>
        </Card>
    );
}
