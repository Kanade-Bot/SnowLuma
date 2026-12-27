import { useState } from 'react';
import { actionErrorMessage } from '@/contexts/ActionFeedbackContext';
import { Modal } from '@/components/interior/modal';
import { Button } from '@/components/ui/button';
import { DropdownSelect } from '@/components/ui/dropdown-select';
import { Input } from '@/components/ui/input';
import type { MockMember } from '@/lib/api/mock-types';
import { Field, InlineError } from './mock-ui';
import { describeMute, memberDisplay } from './shared';
import {
    buildMemberPatch,
    memberFormFromMember,
    MUTE_OPTIONS,
    type MemberEditValue,
    type MemberFormErrors,
} from './member-form';

type DialogErrors = MemberFormErrors & { form?: string };

const ROLE_OPTIONS: ReadonlyArray<{ value: 'admin' | 'member'; label: string }> = [
    { value: 'member', label: '普通成员' },
    { value: 'admin', label: '管理员' },
];

interface MemberEditDialogProps {
    member: MockMember;
    onClose: () => void;
    /** Rejects with the user-facing reason when the backend refuses. */
    onSubmit: (value: MemberEditValue) => Promise<void>;
}

export function MemberEditDialog({ member, onClose, onSubmit }: MemberEditDialogProps) {
    const [form, setForm] = useState(() => memberFormFromMember(member));
    const [errors, setErrors] = useState<DialogErrors>({});
    const [busy, setBusy] = useState(false);
    const isOwner = member.role === 'owner';
    const patch = (change: Partial<typeof form>) =>
        setForm((current) => ({ ...current, ...change }));

    const submit = async () => {
        const built = buildMemberPatch(member, form);

        if (!built.ok) {
            setErrors(built.errors);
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

    return (
        <Modal
            open
            onClose={() => !busy && onClose()}
            title={`编辑成员：${memberDisplay(member)}`}
            description="每一项改动都会以所选操作者的身份产生对应的 QQ 通知；没改动的字段不会被提交。"
            closeOnBackdrop={!busy}
            closeOnEscape={!busy}
            maxWidth={520}
            footer={
                <>
                    <Button variant="outline" disabled={busy} onClick={onClose}>
                        取消
                    </Button>
                    <Button disabled={busy} onClick={() => void submit()}>
                        {busy ? '保存中…' : '保存'}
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
                    <Field label="群名片" error={errors.card}>
                        <Input
                            value={form.card}
                            maxLength={64}
                            aria-label="群名片"
                            aria-invalid={errors.card !== undefined}
                            placeholder={member.nickname}
                            onChange={(event) => patch({ card: event.target.value })}
                        />
                    </Field>
                    <Field label="群头衔" error={errors.title}>
                        <Input
                            value={form.title}
                            maxLength={18}
                            aria-label="群头衔"
                            aria-invalid={errors.title !== undefined}
                            onChange={(event) => patch({ title: event.target.value })}
                        />
                    </Field>
                    <Field label="角色" hint={isOwner ? '群主只能通过「转让群主」更改' : undefined}>
                        {isOwner ? (
                            <Input readOnly value="群主" aria-label="角色" />
                        ) : (
                            <DropdownSelect
                                value={form.role}
                                options={ROLE_OPTIONS}
                                onChange={(role) => patch({ role })}
                                ariaLabel="角色"
                            />
                        )}
                    </Field>
                    <Field label="禁言" hint={`当前：${describeMute(member.shutUpUntil)}`}>
                        <DropdownSelect
                            value={form.mute}
                            options={MUTE_OPTIONS}
                            onChange={(mute) => patch({ mute })}
                            ariaLabel="禁言"
                        />
                    </Field>
                </div>
                <InlineError error={errors.form ?? null} />
            </form>
        </Modal>
    );
}
