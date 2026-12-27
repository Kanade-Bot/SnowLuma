import { useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { Modal } from '@/components/interior/modal';
import { Button } from '@/components/ui/button';
import { Picker } from '@/components/ui/picker';
import type { MockMember } from '@/lib/api/mock-types';
import { Field, InlineError } from './mock-ui';
import { memberPickerOptions } from './shared';
import { useMockAction } from './use-mock-action';

interface TransferOwnerDialogProps {
    groupId: number;
    members: readonly MockMember[];
    store: { refreshWorld: () => Promise<void> };
    onClose: () => void;
}

/** Hands the group to another member; the previous owner becomes an admin. */
export function TransferOwnerDialog({
    groupId,
    members,
    store,
    onClose,
}: TransferOwnerDialogProps) {
    const { api, run, busy, error } = useMockAction();
    const [pick, setPick] = useState('');
    const candidates = members.filter((member) => member.role !== 'owner');
    const options = memberPickerOptions(candidates);
    const picked = candidates.some((member) => String(member.uin) === pick)
        ? pick
        : (options[0]?.value ?? '');
    const target = candidates.find((member) => String(member.uin) === picked);

    const submit = async () => {
        if (!target) {
            return;
        }

        const result = await run(
            {
                title: '正在转让群主',
                successTitle: `群主已转让给 ${target.card || target.nickname}`,
                errorTitle: '转让群主失败',
            },
            async () => {
                await api.mock.updateGroup(groupId, { ownerUin: target.uin });
                await store.refreshWorld();
            },
        );

        if (result.ok) {
            onClose();
        }
    };

    return (
        <Modal
            open
            onClose={() => !busy && onClose()}
            title="转让群主"
            description="新群主必须是当前成员；转让后原群主变为管理员。"
            closeOnBackdrop={!busy}
            closeOnEscape={!busy}
            maxWidth={440}
            footer={
                <>
                    <Button variant="outline" disabled={busy} onClick={onClose}>
                        取消
                    </Button>
                    <Button disabled={busy || !target} onClick={() => void submit()}>
                        <ArrowRightLeft className="size-4" /> {busy ? '转让中…' : '转让'}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-3">
                <Field
                    label="新群主"
                    error={candidates.length === 0 ? '群里没有其他成员可以接任' : undefined}
                >
                    <Picker
                        value={picked}
                        onChange={setPick}
                        options={options}
                        ariaLabel="选择新群主"
                        placeholder="选择新群主…"
                    />
                </Field>
                <InlineError error={error} />
            </div>
        </Modal>
    );
}
