import { useState } from 'react';
import { actionErrorMessage } from '@/contexts/ActionFeedbackContext';
import { Sparkles } from 'lucide-react';
import { Modal } from '@/components/interior/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import { Field, InlineError } from './mock-ui';
import {
    emptyGenerateForm,
    GENERATE_COUNT_MAX,
    parseGenerateForm,
    type GenerateFormValue,
} from './generate-users';

interface GenerateUsersDialogProps {
    onClose: () => void;
    /** Rejects with the user-facing reason when the backend refuses. */
    onSubmit: (value: GenerateFormValue) => Promise<void>;
}

export function GenerateUsersDialog({ onClose, onSubmit }: GenerateUsersDialogProps) {
    const [form, setForm] = useState(emptyGenerateForm);
    const [errors, setErrors] = useState<{ count?: string; seed?: string; form?: string }>({});
    const [busy, setBusy] = useState(false);

    const submit = async () => {
        const parsed = parseGenerateForm(form);

        if (!parsed.ok) {
            setErrors(parsed.errors);
            return;
        }

        setBusy(true);
        setErrors({});

        try {
            await onSubmit(parsed.value);
            onClose();
        } catch (caught) {
            setErrors({ form: actionErrorMessage(caught) });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal
            open
            onClose={() => !busy && onClose()}
            title="批量生成虚拟用户"
            description="昵称、性别、等级与签名由种子决定：相同的种子总是得到相同的一批用户。QQ 号从 21000 起自动分配，不会与已有用户冲突。"
            closeOnBackdrop={!busy}
            closeOnEscape={!busy}
            maxWidth={480}
            footer={
                <>
                    <Button variant="outline" disabled={busy} onClick={onClose}>
                        取消
                    </Button>
                    <Button disabled={busy} onClick={() => void submit()}>
                        <Sparkles className="size-4" /> {busy ? '生成中…' : '生成'}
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
                    <Field label="数量" error={errors.count} hint={`1～${GENERATE_COUNT_MAX}`}>
                        <Input
                            type="number"
                            min={1}
                            max={GENERATE_COUNT_MAX}
                            inputMode="numeric"
                            value={form.count}
                            aria-label="生成数量"
                            aria-invalid={errors.count !== undefined}
                            onChange={(event) =>
                                setForm((current) => ({ ...current, count: event.target.value }))
                            }
                        />
                    </Field>
                    <Field label="种子" error={errors.seed}>
                        <Input
                            value={form.seed}
                            maxLength={256}
                            aria-label="种子"
                            aria-invalid={errors.seed !== undefined}
                            onChange={(event) =>
                                setForm((current) => ({ ...current, seed: event.target.value }))
                            }
                        />
                    </Field>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
                    <div className="flex flex-col">
                        <span className="text-sm">设为好友</span>
                        <span className="text-[11px] text-muted-foreground">
                            生成的用户直接出现在 bot 的好友列表里
                        </span>
                    </div>
                    <ToggleSwitch
                        value={form.friend}
                        onChange={(friend) => setForm((current) => ({ ...current, friend }))}
                        ariaLabel="将生成的用户设为好友"
                    />
                </div>
                <InlineError error={errors.form ?? null} />
            </form>
        </Modal>
    );
}
