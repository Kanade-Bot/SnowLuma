import { useState } from 'react';
import { actionErrorMessage } from '@/contexts/ActionFeedbackContext';
import { Modal } from '@/components/interior/modal';
import { Button } from '@/components/ui/button';
import { DropdownSelect } from '@/components/ui/dropdown-select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import type { MockUser } from '@/lib/api/mock-types';
import { Field, InlineError } from './mock-ui';
import { SEX_OPTIONS, parseUin } from './shared';
import {
    buildUserInput,
    emptyUserForm,
    userFormFromUser,
    type UserFormErrors,
    type UserFormValue,
} from './user-form';

type DialogErrors = UserFormErrors & { form?: string };

interface UserFormDialogProps {
    /** `null` creates a user; the bot's own record edits without the friend switch. */
    user: MockUser | null;
    existingUins: ReadonlySet<number>;
    onClose: () => void;
    /** Rejects with the user-facing reason when the backend refuses the change. */
    onSubmit: (value: UserFormValue) => Promise<void>;
}

export function UserFormDialog({ user, existingUins, onClose, onSubmit }: UserFormDialogProps) {
    const isBot = user?.isBot ?? false;
    const [form, setForm] = useState(() => (user ? userFormFromUser(user) : emptyUserForm()));
    const [errors, setErrors] = useState<DialogErrors>({});
    const [busy, setBusy] = useState(false);
    const patch = (change: Partial<typeof form>) =>
        setForm((current) => ({ ...current, ...change }));

    const submit = async () => {
        const built = buildUserInput(form, { friend: !isBot });
        const next: DialogErrors = built.ok ? {} : { ...built.errors };
        const uin = parseUin(form.uin.trim());

        if (!user && uin !== null && existingUins.has(uin)) {
            next.uin = '这个 QQ 号已存在';
        }

        if (!built.ok || Object.keys(next).length > 0) {
            setErrors(next);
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
            title={user ? (isBot ? '编辑 bot 资料' : '编辑用户') : '添加用户'}
            description={isBot ? 'bot 调用 set_qq_profile 时会覆盖这里的资料。' : undefined}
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
                    <Field
                        label="QQ 号"
                        error={errors.uin}
                        hint={user ? undefined : '5～10 位数字'}
                    >
                        <Input
                            value={form.uin}
                            readOnly={user !== null}
                            disabled={user !== null}
                            inputMode="numeric"
                            aria-label="QQ 号"
                            aria-invalid={errors.uin !== undefined}
                            onChange={(event) => patch({ uin: event.target.value })}
                        />
                    </Field>
                    <Field label="昵称" error={errors.nickname}>
                        <Input
                            value={form.nickname}
                            maxLength={128}
                            aria-label="昵称"
                            aria-invalid={errors.nickname !== undefined}
                            onChange={(event) => patch({ nickname: event.target.value })}
                        />
                    </Field>
                    <Field label="备注" hint={isBot ? undefined : '仅对好友有意义'}>
                        <Input
                            value={form.remark}
                            maxLength={256}
                            aria-label="备注"
                            onChange={(event) => patch({ remark: event.target.value })}
                        />
                    </Field>
                    <Field label="性别">
                        <DropdownSelect
                            value={form.sex}
                            options={SEX_OPTIONS}
                            onChange={(sex) => patch({ sex })}
                            ariaLabel="性别"
                        />
                    </Field>
                    <Field label="年龄" error={errors.age}>
                        <Input
                            type="number"
                            min={0}
                            max={200}
                            inputMode="numeric"
                            value={form.age}
                            aria-label="年龄"
                            aria-invalid={errors.age !== undefined}
                            onChange={(event) => patch({ age: event.target.value })}
                        />
                    </Field>
                    <Field label="等级" error={errors.level}>
                        <Input
                            type="number"
                            min={0}
                            max={1024}
                            inputMode="numeric"
                            value={form.level}
                            aria-label="等级"
                            aria-invalid={errors.level !== undefined}
                            onChange={(event) => patch({ level: event.target.value })}
                        />
                    </Field>
                </div>
                <Field label="签名">
                    <Textarea
                        value={form.sign}
                        rows={2}
                        aria-label="签名"
                        onChange={(event) => patch({ sign: event.target.value })}
                    />
                </Field>
                {!isBot && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
                        <div className="flex flex-col">
                            <span className="text-sm">bot 的好友</span>
                            <span className="text-[11px] text-muted-foreground">
                                关闭后对方从好友列表消失，bot 的 get_friend_list 不再返回此人
                            </span>
                        </div>
                        <ToggleSwitch
                            value={form.isFriend}
                            onChange={(isFriend) => patch({ isFriend })}
                            ariaLabel="设为 bot 的好友"
                        />
                    </div>
                )}
                <InlineError error={errors.form ?? null} />
            </form>
        </Modal>
    );
}
