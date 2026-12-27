import { useMemo, useState } from 'react';
import { Search, TriangleExclamationPoint } from 'lucide-react';
import { SegmentedControl } from '@/components/interior/segmented-control';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Input } from '@/components/ui/input';
import { mockAvatarUrl } from '@/lib/api/mock-types';
import type { MockConversation, MockWorld } from '@/lib/api/mock-types';
import { cn } from '@/lib/utils';
import { botGroupMembership, relativeMockTime } from './conversation';

type ListFilter = 'all' | 'group' | 'private';

const FILTERS: Array<{ value: ListFilter; label: string }> = [
    { value: 'all', label: '全部' },
    { value: 'group', label: '群' },
    { value: 'private', label: '私聊' },
];

const KIND_LABELS: Record<MockConversation['kind'], string> = {
    group: '群',
    private: '私聊',
    temp: '临时',
};

interface ConversationListProps {
    conversations: readonly MockConversation[];
    world: MockWorld | null;
    selectedKey: string | null;
    onSelect: (key: string) => void;
    className?: string;
}

/** Left column: every group and private chat in server order, searchable and filterable. */
export function ConversationList({
    conversations,
    world,
    selectedKey,
    onSelect,
    className,
}: ConversationListProps) {
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<ListFilter>('all');

    const visible = useMemo(() => {
        const needle = query.trim().toLowerCase();

        return conversations.filter((conversation) => {
            if (filter === 'group' && conversation.kind !== 'group') {
                return false;
            }

            if (filter === 'private' && conversation.kind === 'group') {
                return false;
            }

            if (!needle) {
                return true;
            }

            return (
                conversation.title.toLowerCase().includes(needle) ||
                conversation.key.toLowerCase().includes(needle) ||
                String(conversation.groupId ?? conversation.peerUin ?? '').includes(needle)
            );
        });
    }, [conversations, filter, query]);

    return (
        <section aria-label="会话列表" className={cn('flex min-h-0 flex-col', className)}>
            <div className="flex flex-col gap-2 border-b border-border/60 p-3">
                <div className="relative">
                    <Search
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                        type="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="搜索会话…"
                        aria-label="搜索会话"
                        className="pl-9"
                    />
                </div>
                <div className="[&_.ui-segmented]:block [&_.ui-segmented]:w-full">
                    <SegmentedControl
                        label="会话筛选"
                        options={FILTERS}
                        value={filter}
                        onValueChange={(next) => setFilter(next as ListFilter)}
                    />
                </div>
            </div>
            <ScrollArea className="min-h-0 flex-1">
                {visible.length === 0 ? (
                    <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                        {conversations.length === 0 ? '暂无会话' : '没有匹配的会话'}
                    </p>
                ) : (
                    <ul className="flex flex-col p-1">
                        {visible.map((conversation) => (
                            <ConversationRow
                                key={conversation.key}
                                conversation={conversation}
                                world={world}
                                active={conversation.key === selectedKey}
                                onSelect={() => onSelect(conversation.key)}
                            />
                        ))}
                    </ul>
                )}
            </ScrollArea>
        </section>
    );
}

function ConversationRow({
    conversation,
    world,
    active,
    onSelect,
}: {
    conversation: MockConversation;
    world: MockWorld | null;
    active: boolean;
    onSelect: () => void;
}) {
    const botAbsent =
        conversation.kind === 'group' &&
        botGroupMembership(conversation.groupId, world) === 'absent';

    return (
        <li>
            <button
                type="button"
                onClick={onSelect}
                aria-current={active ? 'true' : undefined}
                data-conversation-key={conversation.key}
                data-active={active ? 'true' : undefined}
                className={cn(
                    'flex w-full items-start gap-3 rounded-lg px-2.5 py-2.5 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/40',
                    active ? 'bg-primary/10' : 'hover:bg-accent/40',
                )}
            >
                <img
                    src={mockAvatarUrl(conversation.avatarUin)}
                    alt=""
                    aria-hidden="true"
                    className="media-outline size-10 shrink-0 rounded-lg"
                />
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate text-sm font-medium text-foreground">
                            {conversation.title}
                        </span>
                        <span className="shrink-0 rounded border border-border/60 px-1 text-micro text-muted-foreground">
                            {KIND_LABELS[conversation.kind]}
                        </span>
                        {botAbsent && (
                            <span
                                className="inline-flex shrink-0 items-center gap-0.5 text-micro text-warning-foreground"
                                title="bot 不在该群中，以虚拟用户身份发送的消息不会送达"
                            >
                                <TriangleExclamationPoint className="size-3" aria-hidden="true" />
                                bot 不在群
                            </span>
                        )}
                    </span>
                    <span className="mt-0.5 flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                            {conversation.lastPreview}
                        </span>
                        <span className="shrink-0 text-micro tabular-nums text-muted-foreground">
                            {relativeMockTime(conversation.lastTime)}
                        </span>
                    </span>
                </span>
                {conversation.unread > 0 && (
                    <span
                        aria-label={`${conversation.unread} 条未读`}
                        className="mt-0.5 shrink-0 rounded-full bg-primary px-1.5 text-xs tabular-nums text-primary-foreground"
                    >
                        {conversation.unread}
                    </span>
                )}
            </button>
        </li>
    );
}
