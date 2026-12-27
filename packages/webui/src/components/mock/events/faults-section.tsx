import { useState } from 'react';
import { Bug, Plus, RotateCcw } from 'lucide-react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { InlineError } from '@/components/mock/contacts/mock-ui';
import { useMockAction } from '@/components/mock/contacts/use-mock-action';
import type { MockStore, MockDataSnapshot } from '@/hooks/use-mock-data';
import type { MockFaultRule, MockWorld } from '@/lib/api/mock-types';
import { FaultRuleCard } from './fault-card';
import { FaultFormDialog } from './fault-form-dialog';
import type { FaultRuleInput } from './fault-form';

interface FaultsSectionProps {
    faults: readonly MockFaultRule[];
    world: MockWorld;
    store: Pick<MockStore, 'refreshAll'>;
    streamStatus: MockDataSnapshot['streamStatus'];
}

export function FaultsSection({ faults, world, store, streamStatus }: FaultsSectionProps) {
    const { api, run, busy, error, clearError } = useMockAction();
    const [editor, setEditor] = useState<{ rule: MockFaultRule | null } | null>(null);
    const [resetting, setResetting] = useState(false);
    const active = faults.filter((rule) => rule.enabled).length;

    // With the stream open, every change already arrives as a `fault` frame carrying all rules.
    const sync = async () => {
        if (streamStatus !== 'open') {
            await store.refreshAll();
        }
    };

    const save = async (value: FaultRuleInput) => {
        const existing = editor?.rule;
        const result = await run(
            {
                title: existing ? '正在保存故障规则' : '正在添加故障规则',
                successTitle: existing ? '故障规则已保存' : '故障规则已添加',
                successDetail: value.name || value.id,
                errorTitle: existing ? '保存故障规则失败' : '添加故障规则失败',
            },
            async () => {
                await api.mock.upsertFault(value);
                await sync();
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }
    };

    const remove = async (rule: MockFaultRule) => {
        const result = await run(
            {
                title: '正在删除故障规则',
                successTitle: `已删除「${rule.name}」`,
                errorTitle: '删除故障规则失败',
            },
            async () => {
                await api.mock.removeFault(rule.id);
                await sync();
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }
    };

    const reset = async () => {
        const result = await run(
            {
                title: '正在恢复预设',
                successTitle: '已恢复为三条预设规则',
                errorTitle: '恢复预设失败',
            },
            async () => {
                await api.mock.resetFaults();
                await sync();
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }
    };

    return (
        <Card>
            <CardHeader className="gap-1">
                <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                    <span className="flex items-center gap-2">
                        <Bug className="size-4 text-primary" /> 故障注入
                        {active > 0 && (
                            <Badge variant="warning" className="font-normal tabular-nums">
                                {active} 条生效中
                            </Badge>
                        )}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            className="text-muted-foreground hover:text-foreground"
                            onClick={() => {
                                clearError();
                                setResetting(true);
                            }}
                        >
                            <RotateCcw className="size-3.5" /> 恢复预设
                        </Button>
                        <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                                clearError();
                                setEditor({ rule: null });
                            }}
                        >
                            <Plus className="size-3.5" /> 新建规则
                        </Button>
                    </span>
                </CardTitle>
                <CardDescription className="text-[12px] leading-relaxed">
                    {
                        '故障注入在 OneBot 之下的 Api 层生效：错误会走 OneBot 原有的错误处理路径，bot 看到的与真实协议故障一致。规则只存在于本次运行，不随世界导出。'
                    }
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
                {faults.length === 0 ? (
                    <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                        没有故障规则。点「恢复预设」找回三条预设，或新建一条。
                    </p>
                ) : (
                    faults.map((rule) => (
                        <FaultRuleCard
                            key={rule.id}
                            rule={rule}
                            onSync={sync}
                            onEdit={(target) => {
                                clearError();
                                setEditor({ rule: target });
                            }}
                            onRemove={remove}
                        />
                    ))
                )}
                <InlineError error={error} />
            </CardContent>

            {editor && (
                <FaultFormDialog
                    rule={editor.rule}
                    faults={faults}
                    world={world}
                    onClose={() => setEditor(null)}
                    onSubmit={save}
                />
            )}
            <ConfirmDialog
                open={resetting}
                onOpenChange={(open) => {
                    setResetting(open);

                    if (!open) {
                        clearError();
                    }
                }}
                title="恢复预设故障规则"
                description="将删除全部自定义规则，并把三条预设（下一次发送失败、所有发送延迟 2 秒、30% 概率发送失败）恢复为停用状态。"
                confirmText="恢复预设"
                destructive
                onConfirm={reset}
            />
        </Card>
    );
}
