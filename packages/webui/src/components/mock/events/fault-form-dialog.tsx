import { useState } from 'react';
import { actionErrorMessage } from '@/contexts/ActionFeedbackContext';
import { Modal } from '@/components/interior/modal';
import { DropdownSelect } from '@/components/ui/dropdown-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Picker } from '@/components/ui/picker';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import { Field, InlineError } from '@/components/mock/contacts/mock-ui';
import { groupPickerOptions, userPickerOptions } from '@/components/mock/contacts/shared';
import type { MockFaultRule, MockWorld } from '@/lib/api/mock-types';
import {
    buildFaultRule,
    EFFECT_TYPE_OPTIONS,
    emptyFaultForm,
    FAULT_METHOD_PRESETS,
    faultFormFromRule,
    isPresetFault,
    SCOPE_KIND_OPTIONS,
    type FaultFormErrors,
    type FaultFormState,
    type FaultRuleInput,
} from './fault-form';

type DialogErrors = FaultFormErrors & { form?: string };

interface FaultFormDialogProps {
    /** `null` adds a custom rule. */
    rule: MockFaultRule | null;
    faults: readonly MockFaultRule[];
    world: MockWorld;
    onClose: () => void;
    /** Rejects with the user-facing reason when the backend refuses the rule. */
    onSubmit: (value: FaultRuleInput) => Promise<void>;
}

export function FaultFormDialog({ rule, faults, world, onClose, onSubmit }: FaultFormDialogProps) {
    const editing = rule !== null;
    const [form, setForm] = useState<FaultFormState>(() =>
        rule ? faultFormFromRule(rule) : emptyFaultForm(faults.map((entry) => entry.id)),
    );
    const [errors, setErrors] = useState<DialogErrors>({});
    const [busy, setBusy] = useState(false);
    const patch = (change: Partial<FaultFormState>) =>
        setForm((current) => ({ ...current, ...change }));
    const groupOptions = groupPickerOptions(world.groups);
    const peerOptions = userPickerOptions(world.users);

    const submit = async () => {
        const built = buildFaultRule(form);

        if (!built.ok) {
            setErrors(built.errors);
            return;
        }

        if (!editing && faults.some((entry) => entry.id === built.value.id)) {
            setErrors({ id: '这个 id 已被另一条规则使用' });
            return;
        }

        setBusy(true);
        setErrors({});

        try {
            await onSubmit(built.value);
            onClose();
        } catch (caught) {
            setErrors({ form: actionErrorMessage(caught) });
        } finally {
            setBusy(false);
        }
    };

    const scopeError = form.scopeKind === 'group' ? errors.scopeGroupId : errors.scopePeerUin;

    return (
        <Modal
            open
            onClose={() => !busy && onClose()}
            title={editing ? `编辑故障规则「${rule.name}」` : '新建故障规则'}
            description="规则匹配 OneBot 调用的 Api 方法，命中时抛错、延迟或按概率失败；对已启用的规则，改动立即生效。"
            closeOnBackdrop={!busy}
            closeOnEscape={!busy}
            maxWidth={600}
            maxHeight="min(88dvh, 820px)"
            footer={
                <>
                    <Button variant="outline" disabled={busy} onClick={onClose}>
                        取消
                    </Button>
                    <Button disabled={busy} onClick={() => void submit()}>
                        {busy ? '保存中…' : editing ? '保存' : '添加规则'}
                    </Button>
                </>
            }
        >
            <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                    event.preventDefault();
                    void submit();
                }}
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="id"
                        error={errors.id}
                        hint={
                            editing
                                ? isPresetFault(rule.id)
                                    ? '预设规则的 id 不可改'
                                    : '已有规则的 id 不可改'
                                : undefined
                        }
                    >
                        <Input
                            value={form.id}
                            readOnly={editing}
                            disabled={editing}
                            maxLength={64}
                            spellCheck={false}
                            aria-label="规则 id"
                            aria-invalid={errors.id !== undefined}
                            onChange={(event) => patch({ id: event.target.value })}
                        />
                    </Field>
                    <Field label="名称" error={errors.name} hint="留空时使用 id">
                        <Input
                            value={form.name}
                            maxLength={64}
                            aria-label="规则名称"
                            aria-invalid={errors.name !== undefined}
                            onChange={(event) => patch({ name: event.target.value })}
                        />
                    </Field>
                </div>

                <Field
                    label="匹配的 Api 方法"
                    error={errors.method}
                    hint="`*` 匹配全部；`message.*` 匹配一个区域；`message.send*` 匹配前缀；也可写完整的 area.method"
                >
                    <Input
                        value={form.method}
                        spellCheck={false}
                        aria-label="匹配的 Api 方法"
                        aria-invalid={errors.method !== undefined}
                        className="font-mono"
                        onChange={(event) => patch({ method: event.target.value })}
                    />
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="mr-1 text-[11px] text-muted-foreground">填入：</span>
                        {FAULT_METHOD_PRESETS.map((preset) => (
                            <button
                                key={preset}
                                type="button"
                                onClick={() => patch({ method: preset })}
                                className="cursor-pointer rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40"
                            >
                                {preset}
                            </button>
                        ))}
                    </div>
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="生效范围">
                        <DropdownSelect
                            value={form.scopeKind}
                            options={[...SCOPE_KIND_OPTIONS]}
                            onChange={(scopeKind) => patch({ scopeKind })}
                            ariaLabel="生效范围"
                        />
                    </Field>
                    {form.scopeKind === 'group' && (
                        <Field label="群" error={scopeError}>
                            <Picker
                                value={form.scopeGroupId}
                                onChange={(scopeGroupId) => patch({ scopeGroupId })}
                                options={groupOptions}
                                ariaLabel="选择群"
                                placeholder="选择或输入群号…"
                                validateRaw={(raw) => /^\d{5,10}$/.test(raw)}
                            />
                        </Field>
                    )}
                    {(form.scopeKind === 'private' || form.scopeKind === 'temp') && (
                        <Field label="对方 QQ" error={scopeError}>
                            <Picker
                                value={form.scopePeerUin}
                                onChange={(scopePeerUin) => patch({ scopePeerUin })}
                                options={peerOptions}
                                ariaLabel="选择对方"
                                placeholder="选择或输入 QQ 号…"
                                validateRaw={(raw) => /^\d{5,10}$/.test(raw)}
                            />
                        </Field>
                    )}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="效果类型">
                        <DropdownSelect
                            value={form.effectType}
                            options={[...EFFECT_TYPE_OPTIONS]}
                            onChange={(effectType) => patch({ effectType })}
                            ariaLabel="效果类型"
                        />
                    </Field>
                    {form.effectType === 'error' && (
                        <Field
                            label="错误信息"
                            error={errors.message}
                            hint="bot 的动作会以这段文字失败"
                        >
                            <Input
                                value={form.message}
                                maxLength={256}
                                aria-label="错误信息"
                                aria-invalid={errors.message !== undefined}
                                placeholder="发送失败（mock 注入）"
                                onChange={(event) => patch({ message: event.target.value })}
                            />
                        </Field>
                    )}
                    {form.effectType === 'delay' && (
                        <Field
                            label="延迟（毫秒）"
                            error={errors.ms}
                            hint="0～60000；bot 的动作会等这么久再返回"
                        >
                            <Input
                                type="number"
                                min={0}
                                max={60000}
                                inputMode="numeric"
                                value={form.ms}
                                aria-label="延迟毫秒"
                                aria-invalid={errors.ms !== undefined}
                                onChange={(event) => patch({ ms: event.target.value })}
                            />
                        </Field>
                    )}
                    {form.effectType === 'probability' && (
                        <Field
                            label="失败概率"
                            error={errors.probability}
                            hint="0～1，例如 0.3 表示 30%"
                        >
                            <Input
                                type="number"
                                min={0}
                                max={1}
                                step={0.05}
                                inputMode="decimal"
                                value={form.probability}
                                aria-label="失败概率"
                                aria-invalid={errors.probability !== undefined}
                                onChange={(event) => patch({ probability: event.target.value })}
                            />
                        </Field>
                    )}
                </div>
                {form.effectType === 'probability' && (
                    <Field label="失败时的错误信息" error={errors.probabilityMessage}>
                        <Input
                            value={form.probabilityMessage}
                            maxLength={256}
                            aria-label="失败时的错误信息"
                            aria-invalid={errors.probabilityMessage !== undefined}
                            placeholder="发送失败（mock 注入的随机故障）"
                            onChange={(event) => patch({ probabilityMessage: event.target.value })}
                        />
                    </Field>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="剩余次数"
                        error={errors.remaining}
                        hint="留空表示不限次数；用完后规则不再触发"
                    >
                        <Input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            value={form.remaining}
                            aria-label="剩余次数"
                            aria-invalid={errors.remaining !== undefined}
                            placeholder="不限"
                            onChange={(event) => patch({ remaining: event.target.value })}
                        />
                    </Field>
                    <div className="flex items-end justify-between gap-3 pb-1">
                        <span className="text-xs font-medium text-muted-foreground">立即启用</span>
                        <ToggleSwitch
                            value={form.enabled}
                            onChange={(enabled) => patch({ enabled })}
                            ariaLabel="立即启用这条规则"
                        />
                    </div>
                </div>

                <InlineError error={errors.form ?? null} />
            </form>
        </Modal>
    );
}
