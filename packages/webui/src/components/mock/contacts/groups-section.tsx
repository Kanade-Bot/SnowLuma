import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useFlashMessage } from '@/hooks/use-flash-message';
import type { MockStore } from '@/hooks/use-mock-data';
import type { MockWorld } from '@/lib/api/mock-types';
import { GroupCard } from './group-card';
import { GroupFormDialog, type GroupFormValue } from './group-form-dialog';
import { FlashText, InlineError } from './mock-ui';
import { useMockAction } from './use-mock-action';

interface GroupsSectionProps {
    world: MockWorld;
    store: Pick<MockStore, 'refreshWorld'>;
}

export function GroupsSection({ world, store }: GroupsSectionProps) {
    const { api, run, busy, error } = useMockAction();
    const { msg, flash, setMsg } = useFlashMessage();
    const [creating, setCreating] = useState(false);
    const { groups, users, botUin } = world;

    const createGroup = async (value: GroupFormValue) => {
        if (value.mode !== 'create') {
            return;
        }

        const result = await run(
            {
                title: '正在创建群',
                successTitle: `群「${value.value.name}」已创建`,
                successDetail: String(value.value.groupId),
                errorTitle: '创建群失败',
            },
            async () => {
                await api.mock.addGroup(value.value);
                await store.refreshWorld();
                setMsg(null);
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }

        flash('ok', `已创建群「${value.value.name}」`);
    };

    return (
        <Card>
            <CardHeader className="gap-1">
                <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                    <span>群</span>
                    <Button size="sm" disabled={busy} onClick={() => setCreating(true)}>
                        <Plus className="size-3.5" /> 创建群
                    </Button>
                </CardTitle>
                <CardDescription className="text-[12px] leading-relaxed">
                    {`共 ${groups.length} 个群。成员管理操作会以所选操作者的身份产生群系统事件（禁言、改名片、设管理、踢人等），用来检验 bot 对群通知的处理。`}
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
                <FlashText msg={msg} />

                {groups.length === 0 ? (
                    <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                        还没有群。创建一个群，再把 bot 加进去。
                    </p>
                ) : (
                    groups.map((group) => (
                        <GroupCard
                            key={group.groupId}
                            group={group}
                            users={users}
                            botUin={botUin}
                            store={store}
                        />
                    ))
                )}

                <InlineError error={error} />
            </CardContent>

            {creating && (
                <GroupFormDialog
                    group={null}
                    users={users}
                    onClose={() => setCreating(false)}
                    onSubmit={createGroup}
                />
            )}
        </Card>
    );
}
