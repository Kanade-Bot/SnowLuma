import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useMockData, type MockDataSnapshot, type MockStore } from '@/hooks/use-mock-data';
import { useMockWorkspace } from '@/components/mock/mock-shell';
import { useTheme } from '@/contexts/ThemeContext';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import type { MockConversation, MockMessage, MockRole } from '@/lib/api/mock-types';
import { cn } from '@/lib/utils';
import { ConversationList } from './conversation-list';
import {
    botGroupMembership,
    conversationExists,
    conversationFromKey,
    nextOpenedKey,
    type Existence,
} from './conversation';
import { defaultIdentityUin, identityOptions } from './identity';
import { ComposerArea } from './composer-area';
import { MessageStream } from './message-stream';
import { InfoPanel } from './info-panel';

export interface MockChatSearch {
    conversation?: string;
    highlight?: number;
}

export interface MockChatViewProps {
    search: MockChatSearch;
    /** Keeps `?conversation=` in sync with the list selection. */
    onConversationChange: (key: string) => void;
}

type Column = 'list' | 'stream' | 'info';

function Panel({ className, children }: { className?: string; children: ReactNode }) {
    return (
        <div
            data-ui-surface="panel"
            className={cn(
                'flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-card',
                className,
            )}
        >
            {children}
        </div>
    );
}

/**
 * The chat page: conversation list, message stream with composer, and the
 * info column. Wide screens show all three; `md` keeps the info column in a
 * sheet; below that one column shows at a time.
 */
export function MockChatView({ search, onConversationChange }: MockChatViewProps) {
    const store = useMockWorkspace();
    const data = useMockData(store);
    const { appearance } = useTheme();
    const reduceMotion = appearance.reduceMotion || appearance.disableMotion;
    const wide = useMediaQuery('(min-width: 1024px)');
    const medium = useMediaQuery('(min-width: 768px)');
    const narrow = !medium;

    const [selectedKey, setSelectedKey] = useState<string | null>(search.conversation ?? null);
    const [column, setColumn] = useState<Column>(search.conversation ? 'stream' : 'list');
    const [infoOpen, setInfoOpen] = useState(false);
    const [identityChoice, setIdentityChoice] = useState<{ key: string; uin: number } | null>(null);
    const [roleChoice, setRoleChoice] = useState<{ key: string; role: 'none' | MockRole } | null>(
        null,
    );
    const [replyTarget, setReplyTarget] = useState<{ key: string; entry: MockMessage } | null>(
        null,
    );
    const [onlyBot, setOnlyBot] = useState(false);
    const [mentionHighlight, setMentionHighlight] = useState(true);
    const [localEntries, setLocalEntries] = useState<MockMessage[]>([]);

    const conversation = useMemo(
        () =>
            selectedKey === null
                ? null
                : (data.conversations.find((candidate) => candidate.key === selectedKey) ??
                  conversationFromKey(selectedKey)),
        [selectedKey, data.conversations],
    );
    const existence: Existence =
        selectedKey === null
            ? 'yes'
            : conversationExists(selectedKey, data.conversations, data.world);
    const botUin = data.world?.botUin ?? data.statusInfo?.bot.uin ?? 0;
    const options = useMemo(
        () => (conversation ? identityOptions(conversation, data.world) : []),
        [conversation, data.world],
    );
    const chosen = identityChoice?.key === selectedKey ? identityChoice?.uin : undefined;
    const identity =
        chosen !== undefined && options.some((option) => option.uin === chosen)
            ? chosen
            : defaultIdentityUin(conversation, data.world);
    const roleOverride = roleChoice?.key === selectedKey ? roleChoice.role : 'none';
    const reply = replyTarget?.key === selectedKey ? replyTarget.entry : null;
    // The highlight only applies to the conversation the URL names.
    const highlightId =
        search.highlight !== undefined && search.conversation === selectedKey
            ? search.highlight
            : null;
    const membership = botGroupMembership(conversation?.groupId, data.world);
    const disabledReason =
        identity === null
            ? '没有可用的发言身份：这个世界里除 bot 外没有其他用户。'
            : membership === 'absent'
              ? `bot 不在群 ${conversation?.groupId ?? ''} 中，消息不会被送达；请先把 bot 加入该群。`
              : null;

    const openedRef = useRef<string | null>(null);

    const open = useCallback(
        (key: string) => {
            openedRef.current = key;
            setSelectedKey(key);
            setLocalEntries([]);
            setInfoOpen(false);
            void store.openConversation(key);
        },
        [store],
    );

    // The URL is the source of truth for the open conversation: deep links and
    // back/forward land here, and open even before the list has loaded. The
    // initial state already shows the URL's key, so this is also what loads it.
    useEffect(() => {
        const key = nextOpenedKey(search.conversation, openedRef.current);

        if (key === null) {
            return;
        }

        if (narrow) {
            setColumn('stream');
        }

        open(key);
    }, [search.conversation, open, narrow]);

    // Nothing open yet on a wide screen: land in the first conversation.
    useEffect(() => {
        if (selectedKey !== null || narrow || data.conversations.length === 0) {
            return;
        }

        const first = data.conversations[0];

        if (first) {
            open(first.key);
            onConversationChange(first.key);
        }
    }, [selectedKey, narrow, data.conversations, open, onConversationChange]);

    // Once the SSE frame (or a reload) brings a sent message in, the optimistic copy goes.
    useEffect(() => {
        if (localEntries.length === 0) {
            return;
        }

        const stored = new Set(
            (data.entries.get(selectedKey ?? '') ?? []).map((entry) => entry.id),
        );
        const remaining = localEntries.filter((entry) => !stored.has(entry.id));

        if (remaining.length !== localEntries.length) {
            setLocalEntries(remaining);
        }
    }, [data.entries, localEntries, selectedKey]);

    const selectConversation = (key: string) => {
        if (key === selectedKey) {
            setColumn('stream');
            return;
        }

        open(key);
        setColumn('stream');
        onConversationChange(key);
    };

    const onSent = useCallback((entry: MockMessage) => {
        setLocalEntries((current) =>
            current.some((item) => item.id === entry.id) ? current : [...current, entry],
        );
    }, []);

    const infoPanel = (
        <InfoPanel
            conversation={conversation}
            conversationKey={selectedKey ?? ''}
            world={data.world}
            botUin={botUin}
            faults={data.faults}
            // Narrow screens walk list → stream → info; the sheet closes itself.
            onBack={narrow ? () => setColumn('stream') : null}
        />
    );

    return (
        <div
            data-mock-chat=""
            data-selected-conversation={selectedKey ?? undefined}
            // Fills the viewport without scrolling: top bar (4rem) + page padding
            // (py-5 / sm:py-6) + workspace header (2.5rem) + its gap (1rem).
            className="flex h-[calc(100dvh-10rem)] min-h-[32rem] flex-col gap-3 sm:h-[calc(100dvh-10.5rem)]"
        >
            <div className="grid min-h-0 flex-1 grid-rows-1 gap-3 md:grid-cols-[minmax(13rem,17rem)_minmax(0,1fr)] lg:grid-cols-[minmax(13rem,17rem)_minmax(0,1fr)_minmax(13rem,17rem)]">
                <Panel className={cn(narrow && column !== 'list' && 'hidden')}>
                    <ConversationList
                        conversations={data.conversations}
                        world={data.world}
                        selectedKey={selectedKey}
                        onSelect={selectConversation}
                    />
                </Panel>
                <Panel className={cn(narrow && column !== 'stream' && 'hidden')}>
                    {selectedKey === null ? (
                        <PlaceholderStream />
                    ) : (
                        <StreamColumn
                            data={data}
                            store={store}
                            selectedKey={selectedKey}
                            conversation={conversation}
                            existence={existence}
                            botUin={botUin}
                            identity={identity}
                            roleOverride={roleOverride}
                            reply={reply}
                            localEntries={localEntries}
                            highlightId={highlightId}
                            reduceMotion={reduceMotion}
                            onlyBot={onlyBot}
                            mentionHighlight={mentionHighlight}
                            narrow={narrow}
                            infoInSheet={medium && !wide}
                            onOnlyBotChange={setOnlyBot}
                            onMentionHighlightChange={setMentionHighlight}
                            onIdentityChange={(uin) => setIdentityChoice({ key: selectedKey, uin })}
                            onRoleOverrideChange={(role) =>
                                setRoleChoice({ key: selectedKey, role })
                            }
                            onReply={(entry) => setReplyTarget({ key: selectedKey, entry })}
                            onClearReply={() => setReplyTarget(null)}
                            onSent={onSent}
                            onBack={() => setColumn('list')}
                            onOpenInfo={() => setColumn('info')}
                            onOpenInfoSheet={() => setInfoOpen(true)}
                            disabledReason={disabledReason}
                        />
                    )}
                </Panel>
                {(wide || narrow) && (
                    <Panel className={cn(narrow && column !== 'info' && 'hidden')}>
                        {infoPanel}
                    </Panel>
                )}
            </div>
            {medium && !wide && (
                <Sheet open={infoOpen} onOpenChange={setInfoOpen}>
                    <SheetContent side="right" className="w-96 max-w-[85vw] p-0 sm:max-w-md">
                        <SheetTitle className="sr-only">会话信息</SheetTitle>
                        <SheetDescription className="sr-only">
                            当前会话的资料、管理操作与故障注入。
                        </SheetDescription>
                        {infoPanel}
                    </SheetContent>
                </Sheet>
            )}
        </div>
    );
}

function PlaceholderStream() {
    return (
        <section
            aria-label="消息流"
            className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 text-center"
        >
            <p className="text-sm text-muted-foreground">选择一个会话开始对话</p>
            <p className="text-xs text-muted-foreground">
                以虚拟用户身份发消息，bot 的回复会实时出现在这里。
            </p>
        </section>
    );
}

interface StreamColumnProps {
    data: MockDataSnapshot;
    store: MockStore;
    selectedKey: string;
    conversation: MockConversation | null;
    existence: Existence;
    botUin: number;
    identity: number | null;
    roleOverride: 'none' | MockRole;
    reply: MockMessage | null;
    localEntries: readonly MockMessage[];
    highlightId: number | null;
    reduceMotion: boolean;
    onlyBot: boolean;
    mentionHighlight: boolean;
    narrow: boolean;
    infoInSheet: boolean;
    disabledReason: string | null;
    onOnlyBotChange: (next: boolean) => void;
    onMentionHighlightChange: (next: boolean) => void;
    onIdentityChange: (uin: number) => void;
    onRoleOverrideChange: (role: 'none' | MockRole) => void;
    onReply: (entry: MockMessage) => void;
    onClearReply: () => void;
    onSent: (entry: MockMessage) => void;
    onBack: () => void;
    onOpenInfo: () => void;
    onOpenInfoSheet: () => void;
}

function StreamColumn({
    data,
    store,
    selectedKey,
    conversation,
    existence,
    botUin,
    identity,
    roleOverride,
    reply,
    localEntries,
    highlightId,
    reduceMotion,
    onlyBot,
    mentionHighlight,
    narrow,
    infoInSheet,
    disabledReason,
    onOnlyBotChange,
    onMentionHighlightChange,
    onIdentityChange,
    onRoleOverrideChange,
    onReply,
    onClearReply,
    onSent,
    onBack,
    onOpenInfo,
    onOpenInfoSheet,
}: StreamColumnProps) {
    return (
        <MessageStream
            data={data}
            store={store}
            conversationKey={selectedKey}
            conversation={conversation}
            existence={existence}
            world={data.world}
            botUin={botUin}
            identity={identity}
            localEntries={localEntries}
            highlightId={highlightId}
            reduceMotion={reduceMotion}
            onlyBot={onlyBot}
            onOnlyBotChange={onOnlyBotChange}
            mentionHighlight={mentionHighlight}
            onMentionHighlightChange={onMentionHighlightChange}
            onReply={onReply}
            onBack={narrow ? onBack : null}
            onOpenInfo={narrow ? onOpenInfo : infoInSheet ? onOpenInfoSheet : null}
        >
            {conversation && existence !== 'no' && identity !== null && (
                <ComposerArea
                    key={selectedKey}
                    conversation={conversation}
                    conversationKey={selectedKey}
                    world={data.world}
                    botUin={botUin}
                    identity={identity}
                    onIdentityChange={onIdentityChange}
                    roleOverride={roleOverride}
                    onRoleOverrideChange={onRoleOverrideChange}
                    replyTarget={reply}
                    onClearReply={onClearReply}
                    disabledReason={disabledReason}
                    onSent={onSent}
                />
            )}
            {conversation && existence !== 'no' && identity === null && (
                <p
                    role="status"
                    className="shrink-0 border-t border-border/60 px-3 py-3 text-sm text-muted-foreground"
                >
                    {disabledReason}
                </p>
            )}
        </MessageStream>
    );
}
