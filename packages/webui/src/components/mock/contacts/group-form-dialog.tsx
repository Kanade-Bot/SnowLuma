import { useState } from 'react';
import { actionErrorMessage } from '@/contexts/ActionFeedbackContext';
import { Modal } from '@/components/interior/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Picker } from '@/components/ui/picker';
import { Textarea } from '@/components/ui/textarea';
import type { MockGroup, MockUser } from '@/lib/api/mock-types';
import { Field, InlineError } from './mock-ui';
import { userPickerOptions } from './shared';
import {
    buildGroupCreate,
    buildGroupPatch,
    emptyGroupForm,
    groupFormFromGroup,
    type GroupCreateValue,
    type GroupEditValue,
    type GroupFormErrors,
    type GroupFormState,
} from './group-form';

type DialogErrors = GroupFormErrors & { form?: string };

export type GroupFormValue =
    { mode: 'create'; value: GroupCreateValue } | { mode: 'edit'; value: GroupEditValue };

interface GroupFormDialogProps {
    /** `null` creates a group with its owner as the only member. */
    group: MockGroup | null;
    users: readonly MockUser[];
    onClose: () => void;
    /** Rejects with the user-facing reason when the backend refuses. */
    onSubmit: (value: GroupFormValue) => Promise<void>;
}

export function GroupFormDialog({ group, users, onClose, onSubmit }: GroupFormDialogProps) {
    const creating = group === null;
    const [form, setForm] = useState<GroupFormState>(() =>
        group ? groupFormFromGroup(group) : emptyGroupForm(),
    );
    const [errors, setErrors] = useState<DialogErrors>({});
    const [busy, setBusy] = useState(false);
    const patch = (change: Partial<GroupFormState>) =>
        setForm((current) => ({ ...current, ...change }));
    const ownerOptions = userPickerOptions(users);

    const submit = async () => {
        let value: GroupFormValue;

        if (creating) {
            const built = buildGroupCreate(form);

            if (!built.ok) {
                setErrors(built.errors);
                return;
            }

            value = { mode: 'create', value: built.value };
        } else {
            const built = buildGroupPatch(group, form);

            if (!built.ok) {
                setErrors(built.errors);
                return;
            }

            value = { mode: 'edit', value: built.value };
        }

        setBusy(true);
        setErrors({});

        try {
            await onSubmit(value);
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
            title={creating ? '创建群' : `编辑群「${group.name}」`}
            description={
                creating
                    ? '群主会成为唯一的初始成员；之后再把 bot 和其他用户加进来。'
                    : '改群名会向 bot 推送 group_name_change 通知，其余字段只改 mock 世界。'
            }
            closeOnBackdrop={!busy}
            closeOnEscape={!busy}
            maxWidth={560}
            footer={
                <>
                    <Button variant="outline" disabled={busy} onClick={onClose}>
                        取消
                    </Button>
                    <Button disabled={busy} onClick={() => void submit()}>
                        {busy ? '保存中…' : creating ? '创建' : '保存'}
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
                        label="群号"
                        error={errors.groupId}
                        hint={creating ? '5～10 位数字' : undefined}
                    >
                        <Input
                            value={form.groupId}
                            readOnly={!creating}
                            disabled={!creating}
                            inputMode="numeric"
                            aria-label="群号"
                            aria-invalid={errors.groupId !== undefined}
                            onChange={(event) => patch({ groupId: event.target.value })}
                        />
                    </Field>
                    <Field label="群名" error={errors.name}>
                        <Input
                            value={form.name}
                            maxLength={64}
                            aria-label="群名"
                            aria-invalid={errors.name !== undefined}
                            onChange={(event) => patch({ name: event.target.value })}
                        />
                    </Field>
                    {creating && (
                        <Field label="群主" error={errors.ownerUin} className="sm:col-span-2">
                            <Picker
                                value={form.ownerUin}
                                onChange={(ownerUin) => patch({ ownerUin })}
                                options={ownerOptions}
                                ariaLabel="选择群主"
                                placeholder="选择群主…"
                                validateRaw={(raw) => /^\d{5,10}$/.test(raw)}
                            />
                        </Field>
                    )}
                    <Field
                        label="人数上限"
                        error={errors.memberMax}
                        hint={`当前 ${group?.members.length ?? 1} 人`}
                    >
                        <Input
                            type="number"
                            min={0}
                            max={2000}
                            inputMode="numeric"
                            value={form.memberMax}
                            aria-label="人数上限"
                            aria-invalid={errors.memberMax !== undefined}
                            onChange={(event) => patch({ memberMax: event.target.value })}
                        />
                    </Field>
                </div>
                <Field label="公告">
                    <Textarea
                        value={form.announcement}
                        rows={2}
                        aria-label="公告"
                        onChange={(event) => patch({ announcement: event.target.value })}
                    />
                </Field>
                <Field label="简介">
                    <Textarea
                        value={form.description}
                        rows={2}
                        aria-label="简介"
                        onChange={(event) => patch({ description: event.target.value })}
                    />
                </Field>
                <Field label="群备注" hint="bot 本地对群的备注，只存在于 mock 世界">
                    <Input
                        value={form.remark}
                        aria-label="群备注"
                        onChange={(event) => patch({ remark: event.target.value })}
                    />
                </Field>
                <InlineError error={errors.form ?? null} />
            </form>
        </Modal>
    );
}
