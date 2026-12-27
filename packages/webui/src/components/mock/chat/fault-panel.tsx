import { useMemo, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Dropdown } from '@/components/interior/dropdown';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import { useApi } from '@/lib/api';
import type { MockFaultRule } from '@/lib/api/mock-types';
import { formatMockDateTime } from '@/lib/api/mock-types';
import { conversationRefLabel, type MockConversationRef } from './conversation';
import {
    DEFAULT_FAULT_METHOD,
    PRESET_FAULT_IDS,
    buildCustomFault,
    describeFaultEffect,
    describeFaultRemaining,
    describeFaultScope,
    faultAppliesTo,
    suggestFaultId,
    type CustomFaultInput,
    type FaultEffectType,
} from './faults';
import { useChatAction } from './use-chat-action';

const EFFECT_TYPES: ReadonlyArray<{ value: FaultEffectType; label: string }> = [
    { value: 'error', label: '抛出错误' },
    { value: 'delay', label: '延迟' },
    { value: 'probability', label: '按概率失败' },
];

interface FaultPanelProps {
    conversationKey: string;
    conversationRef: MockConversationRef | null;
    faults: readonly MockFaultRule[];
}

/** Quick fault toggles for the current conversation, plus a scoped custom rule. */
export function FaultPanel({ conversationKey, conversationRef, faults }: FaultPanelProps) {
    const api = useApi();
    const run = useChatAction();
    const [name, setName] = useState('');
    const [method, setMethod] = useState(DEFAULT_FAULT_METHOD);
    const [effectType, setEffectType] = useState<FaultEffectType>('error');
    const [message, setMessage] = useState('发送失败（mock 注入）');
    const [ms, setMs] = useState('2000');
    const [probability, setProbability] = useState('0.3');
    const [remaining, setRemaining] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [removeTarget, setRemoveTarget] = useState<MockFaultRule | null>(null);

    const presets = PRESET_FAULT_IDS.map((id) => faults.find((rule) => rule.id === id)).filter(
        (rule): rule is MockFaultRule => rule !== undefined,
    );
    const scoped = useMemo(
        () =>
            faults.filter(
                (rule) =>
                    !PRESET_FAULT_IDS.includes(rule.id) && faultAppliesTo(rule, conversationRef),
            ),
        [faults, conversationRef],
    );
    const nextId = suggestFaultId(new Set(faults.map((rule) => rule.id)));

    const act = async (
        title: string,
        action: () => Promise<unknown>,
        report: (message: string) => void = setError,
    ) => {
        setBusy(true);
        const result = await run({ title, errorTitle: `${title}失败` }, action);
        setBusy(false);

        if (!result.ok) {
            report(result.error);
        }
    };

    const submit = () => {
        const input: CustomFaultInput = {
            id: nextId,
            name,
            method,
            effectType,
            message,
            ms,
            probability,
            remaining,
        };
        let rule: MockFaultRule;

        try {
            rule = buildCustomFault(input, conversationRef);
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : String(caught));
            return;
        }

        void act('添加故障规则', () => api.mock.upsertFault(rule));
    };

    return (
        <div
            className="flex flex-col gap-3 border-t border-border/60 p-3"
            data-fault-conversation={conversationKey}
        >
            <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-xs font-medium text-muted-foreground">故障注入</h3>
                {conversationRef && (
                    <span className="truncate font-mono text-micro text-muted-foreground">
                        {conversationRefLabel(conversationRef)}
                    </span>
                )}
            </div>
            <ul className="flex flex-col gap-1.5">
                {presets.map((rule) => (
                    <FaultRow
                        key={rule.id}
                        rule={rule}
                        disabled={busy}
                        note={rule.scope ? describeFaultScope(rule) : '所有会话'}
                        onToggle={(next) =>
                            void act('切换故障规则', () =>
                                api.mock.updateFault(rule.id, { enabled: next }),
                            )
                        }
                        onTrigger={() =>
                            void act('触发故障规则', () => api.mock.triggerFault(rule.id))
                        }
                    />
                ))}
                {presets.length === 0 && (
                    <li className="text-xs text-muted-foreground">故障规则尚未加载。</li>
                )}
            </ul>

            {scoped.length > 0 && (
                <>
                    <h4 className="text-xs font-medium text-muted-foreground">
                        作用于当前会话的自定义规则
                    </h4>
                    <ul className="flex flex-col gap-1.5">
                        {scoped.map((rule) => (
                            <FaultRow
                                key={rule.id}
                                rule={rule}
                                disabled={busy}
                                note={`${rule.method} · ${describeFaultScope(rule)}`}
                                onToggle={(next) =>
                                    void act('切换故障规则', () =>
                                        api.mock.updateFault(rule.id, { enabled: next }),
                                    )
                                }
                                onTrigger={() =>
                                    void act('触发故障规则', () => api.mock.triggerFault(rule.id))
                                }
                                onRemove={() => setRemoveTarget(rule)}
                            />
                        ))}
                    </ul>
                </>
            )}

            <details className="rounded-lg border border-border/60 px-2.5 py-2">
                <summary className="cursor-pointer text-xs font-medium text-foreground">
                    添加仅作用于当前会话的规则
                </summary>
                <div className="mt-2 flex flex-col gap-2">
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">名称（可选）</span>
                        <Input
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            placeholder="例如：群发送失败一次"
                            maxLength={64}
                            className="h-8 text-xs"
                        />
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">匹配的 Api 方法</span>
                        <Input
                            value={method}
                            onChange={(event) => setMethod(event.target.value)}
                            className="h-8 font-mono text-xs"
                            spellCheck={false}
                        />
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">效果</span>
                        <Dropdown
                            label="效果类型"
                            value={effectType}
                            onChange={(next) => setEffectType(next as FaultEffectType)}
                            items={EFFECT_TYPES.map((option) => ({
                                value: option.value,
                                label: option.label,
                            }))}
                            className="w-full"
                        />
                    </label>
                    {effectType === 'delay' ? (
                        <label className="flex flex-col gap-1">
                            <span className="text-xs text-muted-foreground">
                                延迟（毫秒，0～60000）
                            </span>
                            <Input
                                value={ms}
                                onChange={(event) => setMs(event.target.value)}
                                inputMode="numeric"
                                className="h-8 font-mono text-xs"
                            />
                        </label>
                    ) : (
                        <>
                            {effectType === 'probability' && (
                                <label className="flex flex-col gap-1">
                                    <span className="text-xs text-muted-foreground">
                                        概率（0～1，例如 0.3）
                                    </span>
                                    <Input
                                        value={probability}
                                        onChange={(event) => setProbability(event.target.value)}
                                        inputMode="decimal"
                                        className="h-8 font-mono text-xs"
                                    />
                                </label>
                            )}
                            <label className="flex flex-col gap-1">
                                <span className="text-xs text-muted-foreground">错误信息</span>
                                <Input
                                    value={message}
                                    onChange={(event) => setMessage(event.target.value)}
                                    maxLength={256}
                                    className="h-8 text-xs"
                                />
                            </label>
                        </>
                    )}
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">
                            剩余次数（留空表示不限）
                        </span>
                        <Input
                            value={remaining}
                            onChange={(event) => setRemaining(event.target.value)}
                            inputMode="numeric"
                            placeholder="例如 1"
                            className="h-8 w-32 font-mono text-xs"
                        />
                    </label>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="self-start"
                        disabled={busy}
                        onClick={submit}
                    >
                        添加规则
                    </Button>
                </div>
            </details>

            {error && (
                <p
                    role="alert"
                    className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                    {error}
                </p>
            )}

            <RemoveFaultDialog
                rule={removeTarget}
                onOpenChange={(open) => {
                    if (!open) {
                        setRemoveTarget(null);
                    }
                }}
            />
        </div>
    );
}

/** Deleting a rule is destructive: it confirms and names the rule before calling the API. */
export function RemoveFaultDialog({
    rule,
    onOpenChange,
}: {
    rule: MockFaultRule | null;
    onOpenChange: (open: boolean) => void;
}) {
    const api = useApi();

    return (
        <ConfirmDialog
            open={rule !== null}
            onOpenChange={onOpenChange}
            title="删除故障规则"
            description={
                rule
                    ? `删除「${rule.name}」（${rule.method} · ${describeFaultScope(rule)}）后，它不再注入故障。`
                    : undefined
            }
            confirmText="删除"
            destructive
            activity={{ title: '删除故障规则', errorTitle: '删除失败' }}
            onConfirm={async () => {
                if (!rule) {
                    throw new Error('没有要删除的故障规则');
                }

                await api.mock.removeFault(rule.id);
            }}
        />
    );
}

function FaultRow({
    rule,
    note,
    disabled,
    onToggle,
    onTrigger,
    onRemove,
}: {
    rule: MockFaultRule;
    note: string;
    disabled: boolean;
    onToggle: (next: boolean) => void;
    onTrigger: () => void;
    onRemove?: () => void;
}) {
    return (
        <li
            className="flex items-start gap-2 rounded-lg border border-border/50 px-2 py-1.5"
            data-fault-id={rule.id}
            data-enabled={rule.enabled ? 'true' : undefined}
        >
            <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-foreground">{rule.name}</div>
                <div className="truncate font-mono text-micro text-muted-foreground">{note}</div>
                <div className="text-xs text-muted-foreground">
                    {describeFaultEffect(rule.effect)}
                    <span className="ml-1.5 tabular-nums">
                        · 命中 {rule.hits} · {describeFaultRemaining(rule)}
                    </span>
                    {rule.lastFiredAt !== undefined && (
                        <span className="ml-1.5 tabular-nums">
                            · 最近 {formatMockDateTime(rule.lastFiredAt)}
                        </span>
                    )}
                </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
                {rule.remaining !== undefined && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        onClick={onTrigger}
                        title="启用并把剩余次数设为 1"
                    >
                        立即触发一次
                    </Button>
                )}
                {onRemove && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        onClick={onRemove}
                        aria-label={`删除规则 ${rule.name}`}
                        className="text-destructive"
                    >
                        删除
                    </Button>
                )}
                <ToggleSwitch
                    value={rule.enabled}
                    ariaLabel={`启用 ${rule.name}`}
                    disabled={disabled}
                    onChange={onToggle}
                />
            </div>
        </li>
    );
}
