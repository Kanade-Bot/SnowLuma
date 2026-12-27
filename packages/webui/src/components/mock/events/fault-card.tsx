import { useState } from 'react';
import { Pencil, Play, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import { InlineError } from '@/components/mock/contacts/mock-ui';
import { useMockAction } from '@/components/mock/contacts/use-mock-action';
import type { MockFaultRule } from '@/lib/api/mock-types';
import { isPresetFault } from './fault-form';
import {
    describeFaultEffect,
    describeFaultRemaining,
    describeFaultScope,
    formatFaultFiredAt,
} from './fault-summary';

interface FaultRuleCardProps {
    rule: MockFaultRule;
    /** Re-reads the rules when the live stream cannot be relied on. */
    onSync: () => Promise<void>;
    onEdit: (rule: MockFaultRule) => void;
    /** Deletes the rule once the card's own confirmation is accepted. Rejects to keep the dialog open. */
    onRemove: (rule: MockFaultRule) => Promise<void>;
}

/** One rule: what it matches, what it does, how often it fired, and the controls that change that. */
export function FaultRuleCard({ rule, onSync, onEdit, onRemove }: FaultRuleCardProps) {
    const { api, run, busy, error, clearError } = useMockAction();
    const [confirming, setConfirming] = useState(false);
    const preset = isPresetFault(rule.id);

    const toggle = async (enabled: boolean) => {
        await run(
            {
                title: enabled ? '正在启用故障规则' : '正在停用故障规则',
                successTitle: enabled ? `已启用「${rule.name}」` : `已停用「${rule.name}」`,
                errorTitle: '更新故障规则失败',
            },
            async () => {
                await api.mock.updateFault(rule.id, { enabled });
                await onSync();
            },
        );
    };

    const trigger = async () => {
        await run(
            {
                title: `正在触发「${rule.name}」`,
                successTitle: `「${rule.name}」已触发一次`,
                successDetail: '规则已启用并限定为下一次匹配的调用',
                errorTitle: '触发故障规则失败',
            },
            async () => {
                await api.mock.triggerFault(rule.id);
                await onSync();
            },
        );
    };

    return (
        <div
            className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card/40 p-3.5"
            data-fault-id={rule.id}
            data-fault-effect={rule.effect.type}
            data-fault-enabled={rule.enabled ? 'true' : 'false'}
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                    <ToggleSwitch
                        value={rule.enabled}
                        disabled={busy}
                        ariaLabel={`启用 ${rule.name}`}
                        onChange={(next) => void toggle(next)}
                    />
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-medium">{rule.name}</span>
                            <Badge
                                variant="outline"
                                className="font-mono text-[10.5px] font-normal"
                            >
                                {rule.id}
                            </Badge>
                            <Badge variant="secondary" className="font-normal">
                                {preset ? '预设' : '自定义'}
                            </Badge>
                            {!rule.enabled && (
                                <Badge variant="secondary" className="font-normal">
                                    已停用
                                </Badge>
                            )}
                        </div>
                        <div
                            className="mt-0.5 font-mono text-xs text-muted-foreground"
                            data-fault-method={rule.method}
                        >
                            {rule.method}
                        </div>
                    </div>
                </div>
                <div className="flex items-center gap-1">
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void trigger()}
                    >
                        <Play className="size-3.5" /> 立即触发一次
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`编辑 ${rule.name}`}
                        title="编辑"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => onEdit(rule)}
                    >
                        <Pencil className="size-4" />
                    </Button>
                    {!preset && (
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`删除 ${rule.name}`}
                            title="删除"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => {
                                clearError();
                                setConfirming(true);
                            }}
                        >
                            <Trash2 className="size-4" />
                        </Button>
                    )}
                </div>
            </div>

            <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
                <dt className="text-muted-foreground">范围</dt>
                <dd>{describeFaultScope(rule.scope)}</dd>
                <dt className="text-muted-foreground">效果</dt>
                <dd data-fault-effect-summary>{describeFaultEffect(rule.effect)}</dd>
                <dt className="text-muted-foreground">次数</dt>
                <dd className="tabular-nums" data-fault-remaining={describeFaultRemaining(rule)}>
                    {describeFaultRemaining(rule)} · 已命中 {rule.hits} 次 · 最近触发{' '}
                    {formatFaultFiredAt(rule.lastFiredAt)}
                </dd>
            </dl>

            <InlineError error={error} />

            {!preset && (
                <ConfirmDialog
                    open={confirming}
                    onOpenChange={(open) => {
                        setConfirming(open);

                        if (!open) {
                            clearError();
                        }
                    }}
                    title="删除故障规则"
                    description={
                        <>
                            将删除「{rule.name}」（{rule.id}），bot 的调用随即恢复正常。
                        </>
                    }
                    confirmText="删除"
                    destructive
                    onConfirm={() => onRemove(rule)}
                />
            )}
        </div>
    );
}
