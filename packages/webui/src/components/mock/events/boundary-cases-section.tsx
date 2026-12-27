import { useMemo, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Picker } from '@/components/ui/picker';
import { FlashText, InlineError } from '@/components/mock/contacts/mock-ui';
import { userPickerOptions } from '@/components/mock/contacts/shared';
import { useMockAction } from '@/components/mock/contacts/use-mock-action';
import { useFlashMessage } from '@/hooks/use-flash-message';
import type { MockStore } from '@/hooks/use-mock-data';
import {
    mockAvatarUrl,
    type MockConversation,
    type MockUser,
    type MockWorld,
} from '@/lib/api/mock-types';
import {
    BOUNDARY_CASES,
    boundaryInput,
    pickEmojiAuthor,
    type BoundaryCaseId,
} from './boundary-cases';

interface BoundaryCasesSectionProps {
    world: MockWorld;
    conversations: readonly MockConversation[];
    store: Pick<MockStore, 'refreshWorld' | 'refreshConversations'>;
}

function conversationKindLabel(conversation: MockConversation): string {
    switch (conversation.kind) {
        case 'group':
            return `群 ${conversation.groupId}`;
        case 'private':
            return `私聊 ${conversation.peerUin}`;
        case 'temp':
            return `临时会话 ${conversation.peerUin}（群 ${conversation.groupId}）`;
    }
}

/** Who may speak in the conversation: any non-bot member, or the peer of a private chat. */
function authorsOf(world: MockWorld, conversation: MockConversation | undefined): MockUser[] {
    if (!conversation) {
        return [];
    }

    if (conversation.kind !== 'group') {
        return world.users.filter((user) => user.uin === conversation.peerUin && !user.isBot);
    }

    const group = world.groups.find((entry) => entry.groupId === conversation.groupId);
    const memberUins = new Set(
        (group?.members ?? []).filter((member) => !member.isBot).map((member) => member.uin),
    );
    return world.users.filter((user) => memberUins.has(user.uin));
}

export function BoundaryCasesSection({ world, conversations, store }: BoundaryCasesSectionProps) {
    const { api, run, busy, error, clearError } = useMockAction();
    const { msg, flash } = useFlashMessage();
    const [targetValue, setTargetValue] = useState('');
    const [authorValue, setAuthorValue] = useState('');
    const [lastSent, setLastSent] = useState<{ label: string; messageId: number } | null>(null);
    const { users, groups, botUin } = world;

    const targetOptions = useMemo(
        () =>
            conversations.map((conversation) => ({
                value: conversation.key,
                label: conversation.title,
                sub: conversationKindLabel(conversation),
                avatar: mockAvatarUrl(conversation.avatarUin),
            })),
        [conversations],
    );
    const pickedTarget = targetOptions.some((option) => option.value === targetValue)
        ? targetValue
        : (targetOptions[0]?.value ?? '');
    const conversation = conversations.find((entry) => entry.key === pickedTarget);
    const authors = useMemo(() => authorsOf(world, conversation), [world, conversation]);
    const authorOptions = useMemo(() => userPickerOptions(authors), [authors]);
    // The group owner speaks by default, matching who usually triggers a bot's admin paths.
    const defaultAuthor = String(
        (conversation?.kind === 'group'
            ? (authors.find(
                  (user) =>
                      user.uin ===
                      groups.find((group) => group.groupId === conversation.groupId)?.ownerUin,
              ) ?? authors[0])
            : authors[0]
        )?.uin ?? '',
    );
    const pickedAuthor = authorOptions.some((option) => option.value === authorValue)
        ? authorValue
        : defaultAuthor;
    const blocked = !conversation || pickedAuthor === '';

    const send = async (id: BoundaryCaseId) => {
        if (blocked || !conversation) {
            return;
        }

        const label = BOUNDARY_CASES.find((entry) => entry.id === id)?.label ?? id;
        const emojiAuthor = id === 'emoji' ? pickEmojiAuthor(users, conversation, groups) : null;
        const groupId = conversation.groupId;
        const result = await run(
            {
                title: `正在发送「${label}」`,
                successTitle: `已发送「${label}」`,
                successDetail: (response) => `message_id：${response.entry.onebotMessageId}`,
                errorTitle: `发送「${label}」失败`,
            },
            async () => {
                if (emojiAuthor?.kind === 'create') {
                    await api.mock.addUser({
                        uin: emojiAuthor.uin,
                        nickname: emojiAuthor.nickname,
                    });

                    // A group speaker should be a member, or the join notice the bot expects is missing.
                    if (groupId !== undefined) {
                        await api.mock.addMember(groupId, {
                            uin: emojiAuthor.uin,
                            joinType: 'approve',
                        });
                    }
                }

                // Created or reused, the emoji user is the one speaking.
                const authorUin = emojiAuthor?.uin ?? Number(pickedAuthor);
                const response = await api.mock.sendMessage(
                    conversation.key,
                    boundaryInput(id, { botUin, authorUin }),
                );
                await store.refreshWorld();
                await store.refreshConversations();
                return response;
            },
        );

        if (result.ok) {
            setLastSent({ label, messageId: result.value.entry.onebotMessageId });

            if (emojiAuthor?.kind === 'create') {
                flash(
                    'ok',
                    `已新建昵称含 emoji 的用户 ${emojiAuthor.nickname}（${emojiAuthor.uin}）`,
                );
            }
        }
    };

    return (
        <Card>
            <CardHeader className="gap-1">
                <CardTitle className="flex items-center gap-2 text-[15px]">
                    <FlaskConical className="size-4 text-primary" /> 边界用例快捷按钮
                </CardTitle>
                <CardDescription className="text-[12px] leading-relaxed">
                    一次点击就向所选会话发送一条容易出问题的消息，用来检验 bot 对特殊内容的处理。
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">目标会话</span>
                        <Picker
                            value={pickedTarget}
                            onChange={(next) => {
                                setTargetValue(next);
                                setAuthorValue('');
                            }}
                            options={targetOptions}
                            ariaLabel="选择目标会话"
                            placeholder={conversations.length === 0 ? '还没有会话' : '选择会话…'}
                            disabled={conversations.length === 0}
                        />
                    </div>
                    <div className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">发言者</span>
                        <Picker
                            value={pickedAuthor}
                            onChange={setAuthorValue}
                            options={authorOptions}
                            ariaLabel="选择发言者"
                            placeholder="选择发言者…"
                            disabled={authorOptions.length === 0}
                        />
                    </div>
                </div>

                {conversations.length === 0 ? (
                    <p className="text-xs text-warning">
                        还没有可用的会话：先把 bot 加进一个群，或添加一个好友。
                    </p>
                ) : blocked ? (
                    <p className="text-xs text-warning">所选会话里没有能发言的虚拟用户。</p>
                ) : null}

                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {BOUNDARY_CASES.map((entry) => (
                        <Button
                            key={entry.id}
                            type="button"
                            variant="outline"
                            data-boundary-case={entry.id}
                            aria-label={`发送边界用例：${entry.label}`}
                            disabled={busy || blocked}
                            onClick={() => {
                                clearError();
                                void send(entry.id);
                            }}
                            className="h-auto flex-col items-start justify-start gap-0.5 whitespace-normal py-2 text-left font-normal"
                        >
                            <span className="text-sm font-medium">{entry.label}</span>
                            <span className="text-[11px] font-normal leading-relaxed text-muted-foreground">
                                {entry.description}
                            </span>
                        </Button>
                    ))}
                </div>

                {(lastSent || msg) && (
                    <p
                        role="status"
                        className="text-xs text-success"
                        data-last-sent={lastSent ? String(lastSent.messageId) : undefined}
                    >
                        {lastSent && (
                            <>
                                {`已发送「${lastSent.label}」，bot 看到的 message_id：`}
                                <span className="font-mono tabular-nums">{lastSent.messageId}</span>
                            </>
                        )}
                        {lastSent && msg ? ' · ' : ''}
                        <FlashText msg={msg} />
                    </p>
                )}
                <InlineError error={error} />
            </CardContent>
        </Card>
    );
}
