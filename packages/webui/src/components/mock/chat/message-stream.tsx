import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Info, LoaderCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useApi } from '@/lib/api';
import { mockAvatarUrl } from '@/lib/api/mock-types';
import type { MockConversation, MockEntry, MockMessage, MockWorld } from '@/lib/api/mock-types';
import type { MessageElement } from '@/lib/api/mock-element';
import type { MockDataSnapshot, MockStore } from '@/hooks/use-mock-data';
import { cn } from '@/lib/utils';
import {
    atNameResolver,
    botGroupMembership,
    conversationLabel,
    entryAuthorName,
    entryPreview,
    findEntryByOneBotId,
    findGroup,
    findQuotedEntry,
    mentionsBot,
    uinDisplayName,
    type Existence,
} from './conversation';
import { MessageRow, SystemLine } from './message-row';
import { MessageMenu, RecallDialog, ReactionDialog, type MessageMenuTarget } from './message-menu';
import { ConnectionInfoButton } from './connection-info';
import { useChatAction } from './use-chat-action';

const BOTTOM_SLACK = 80;
const TOP_SLACK = 80;
const HIGHLIGHT_MS = 2000;
const MENU_WIDTH = 232;
// A shared empty list keeps `stored` referentially stable before a conversation loads.
const NO_ENTRIES: readonly MockEntry[] = [];
const KIND_LABELS: Record<MockConversation['kind'], string> = {
    group: '群',
    private: '私聊',
    temp: '临时会话',
};

/** Stored entries plus messages the page sent before their SSE frame arrived, in `n` order. */
export function mergeEntries(
    stored: readonly MockEntry[],
    local: readonly MockMessage[],
    conversationKey: string,
): MockEntry[] {
    const present = new Set(stored.map((entry) => entry.id));
    const extra = local.filter(
        (entry) => !present.has(entry.id) && entry.conversationKey === conversationKey,
    );

    if (extra.length === 0) {
        return [...stored];
    }

    return [...stored, ...extra].sort((a, b) => a.n - b.n);
}

function findEntryElement(viewport: HTMLElement, entryId: string): HTMLElement | null {
    for (const element of viewport.querySelectorAll<HTMLElement>('[data-entry-id]')) {
        if (element.dataset.entryId === entryId) {
            return element;
        }
    }

    return null;
}

function offsetFromViewport(element: Element, viewport: HTMLElement): number {
    return element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
}

interface HeaderToggleProps {
    label: string;
    active: boolean;
    onChange: (next: boolean) => void;
}

function HeaderToggle({ label, active, onChange }: HeaderToggleProps) {
    return (
        <button
            type="button"
            aria-pressed={active}
            onClick={() => onChange(!active)}
            className={cn(
                'h-8 rounded-md border px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/40',
                active
                    ? 'border-primary/40 bg-primary/15 text-primary'
                    : 'border-border/60 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
        >
            {label}
        </button>
    );
}

export interface MessageStreamProps {
    data: MockDataSnapshot;
    store: MockStore;
    conversationKey: string;
    conversation: MockConversation | null;
    existence: Existence;
    world: MockWorld | null;
    botUin: number;
    /** The uin the composer speaks as; decides which reactions are "mine". */
    identity: number | null;
    localEntries: readonly MockMessage[];
    /** The `?highlight=` message id; applied once per appearance in the URL. */
    highlightId: number | null;
    reduceMotion: boolean;
    onlyBot: boolean;
    onOnlyBotChange: (next: boolean) => void;
    mentionHighlight: boolean;
    onMentionHighlightChange: (next: boolean) => void;
    onReply: (entry: MockMessage) => void;
    /** Narrow screens: back to the list and forward to the info column. */
    onBack: (() => void) | null;
    onOpenInfo: (() => void) | null;
    /** The composer, rendered under the stream inside the same column. */
    children?: ReactNode;
}

/** Middle column: the message list with its pagination, context menu and dialogs. */
export function MessageStream({
    data,
    store,
    conversationKey,
    conversation,
    existence,
    world,
    botUin,
    identity,
    localEntries,
    highlightId,
    reduceMotion,
    onlyBot,
    onOnlyBotChange,
    mentionHighlight,
    onMentionHighlightChange,
    onReply,
    onBack,
    onOpenInfo,
    children,
}: MessageStreamProps) {
    const api = useApi();
    const run = useChatAction();
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const atBottomRef = useRef(true);
    const anchorRef = useRef<{ id: string; offset: number } | null>(null);
    const lastKeyRef = useRef<string | null>(null);
    const lastIdRef = useRef<string | null>(null);
    const appliedHighlightRef = useRef<string | null>(null);
    const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
    const [menuTarget, setMenuTarget] = useState<MessageMenuTarget | null>(null);
    const [recallTarget, setRecallTarget] = useState<MockMessage | null>(null);
    const [reactTarget, setReactTarget] = useState<MockMessage | null>(null);
    const [flashId, setFlashId] = useState<number | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);

    const stored = data.entries.get(conversationKey) ?? NO_ENTRIES;
    const entries = useMemo(
        () => mergeEntries(stored, localEntries, conversationKey),
        [stored, localEntries, conversationKey],
    );
    const visible = useMemo(
        () =>
            onlyBot ? entries.filter((entry) => entry.kind === 'message' && entry.isBot) : entries,
        [entries, onlyBot],
    );

    const groupId = conversation?.groupId;
    const membership = botGroupMembership(groupId, world);
    const loadError = data.loadErrors.get(conversationKey);
    const isLoading = data.loading.has(conversationKey);
    const hasMore = data.hasMore.has(conversationKey);
    const mediaBase = data.statusInfo?.mediaBase;
    const resolveName = useMemo(() => atNameResolver(world, groupId), [world, groupId]);

    // The Radix viewport owns scrolling and its scroll events do not reach React's root,
    // so the listener hangs off the element directly.
    useEffect(() => {
        const viewport = viewportRef.current;

        if (!viewport) {
            return;
        }

        const onScroll = () => {
            atBottomRef.current =
                viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < BOTTOM_SLACK;

            if (viewport.scrollTop < TOP_SLACK && hasMore && !isLoading) {
                const first = viewport.querySelector<HTMLElement>('[data-entry-id]');

                if (first?.dataset.entryId) {
                    anchorRef.current = {
                        id: first.dataset.entryId,
                        offset: offsetFromViewport(first, viewport),
                    };
                    void store.loadOlder(conversationKey);
                }
            }
        };

        viewport.addEventListener('scroll', onScroll, { passive: true });

        return () => viewport.removeEventListener('scroll', onScroll);
    }, [store, conversationKey, hasMore, isLoading]);

    // Keep the first visible entry in place when an older page is prepended; otherwise
    // follow new entries, but only while the tester had not scrolled up.
    useLayoutEffect(() => {
        const viewport = viewportRef.current;

        if (!viewport) {
            return;
        }

        const anchor = anchorRef.current;

        if (anchor) {
            if (isLoading) {
                return;
            }

            anchorRef.current = null;
            const element = findEntryElement(viewport, anchor.id);

            if (element) {
                viewport.scrollTop += offsetFromViewport(element, viewport) - anchor.offset;
            }

            return;
        }

        if (lastKeyRef.current !== conversationKey) {
            lastKeyRef.current = conversationKey;
            lastIdRef.current = null;
            atBottomRef.current = true;
            viewport.scrollTop = viewport.scrollHeight;
            return;
        }

        const last = entries[entries.length - 1];

        if (last && last.id !== lastIdRef.current) {
            lastIdRef.current = last.id;

            if (atBottomRef.current) {
                viewport.scrollTop = viewport.scrollHeight;
            }
        }
    }, [entries, conversationKey, isLoading]);

    // Media that finishes loading grows the list; stay pinned while the tester is at the bottom.
    useEffect(() => {
        const content = contentRef.current;
        const viewport = viewportRef.current;

        if (!content || !viewport || typeof ResizeObserver === 'undefined') {
            return;
        }

        const observer = new ResizeObserver(() => {
            if (atBottomRef.current) {
                viewport.scrollTop = viewport.scrollHeight;
            }
        });
        observer.observe(content);

        return () => observer.disconnect();
    }, [conversationKey]);

    // The flash timer lives in a ref: this effect re-runs whenever entries arrive, and a
    // cleanup-returning timer would be cancelled by the next frame before it could fade.
    useEffect(
        () => () => {
            if (flashTimer.current !== null) {
                clearTimeout(flashTimer.current);
            }
        },
        [],
    );

    // Deep-link highlight: centre the entry and flash it once per appearance in the URL.
    // A layout effect so it wins over the follow-the-bottom scroll in the same commit,
    // before the browser paints, instead of flashing the bottom of the stream first.
    useLayoutEffect(() => {
        const viewport = viewportRef.current;

        if (highlightId === null || !viewport) {
            appliedHighlightRef.current = null;

            if (flashTimer.current !== null) {
                clearTimeout(flashTimer.current);
                flashTimer.current = null;
            }

            setFlashId(null);
            return;
        }

        const target = findEntryByOneBotId(entries, highlightId);

        if (!target) {
            return;
        }

        const token = `${conversationKey}:${highlightId}`;

        if (appliedHighlightRef.current === token) {
            return;
        }

        appliedHighlightRef.current = token;
        const element = findEntryElement(viewport, target.id);

        if (element) {
            const offset = offsetFromViewport(element, viewport);
            viewport.scrollTop += offset - (viewport.clientHeight - element.offsetHeight) / 2;
            atBottomRef.current = false;
        }

        setFlashId(highlightId);
        flashTimer.current = setTimeout(() => {
            flashTimer.current = null;
            setFlashId(null);
        }, HIGHLIGHT_MS);
    }, [entries, highlightId, conversationKey]);

    const toggleExpanded = (id: string) =>
        setExpandedIds((current) => {
            const next = new Set(current);

            if (next.has(id)) {
                next.delete(id);
            } else {
                next.add(id);
            }

            return next;
        });

    const openMenu = (entry: MockMessage, x: number, y: number, keyboard: boolean) =>
        setMenuTarget({ entry, x, y, keyboard });

    const onContextMenu = (entry: MockMessage) => (event: React.MouseEvent<HTMLElement>) => {
        event.preventDefault();
        const keyboard = event.clientX === 0 && event.clientY === 0;
        const rect = event.currentTarget.getBoundingClientRect();

        if (keyboard) {
            openMenu(entry, rect.left + 24, rect.top + Math.min(rect.height, 24), true);
        } else {
            openMenu(entry, event.clientX, event.clientY, false);
        }
    };

    const toggleReaction = async (entry: MockMessage, emojiId: string, already: boolean) => {
        if (identity === null) {
            return;
        }

        setActionError(null);
        const result = await run(
            { title: already ? '取消表情回应' : '添加表情回应', errorTitle: '表情回应失败' },
            () => api.mock.react(entry.id, { uin: identity, emojiId, add: !already }),
        );

        if (!result.ok) {
            setActionError(result.error);
        }
    };

    const renderQuote = (element: MessageElement): ReactNode => {
        const quoted = findQuotedEntry([element], entries);

        if (!quoted || quoted.recalled) {
            return (
                <span className="inline-flex items-center rounded border border-dashed border-border/70 px-1.5 py-0.5 text-xs text-muted-foreground">
                    回复{quoted?.recalled ? '（原消息已撤回）' : '（原消息不在当前页）'}
                </span>
            );
        }

        return (
            <span className="mb-1 block border-l-2 border-primary/50 pl-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{entryAuthorName(quoted)}</span>
                <span className="ml-1.5 line-clamp-2">{entryPreview(quoted)}</span>
            </span>
        );
    };

    const reload = () => void store.openConversation(conversationKey);
    const title = conversation?.title ?? conversationLabel(conversationKey);
    const group = findGroup(world, groupId);
    const reactTargetMine =
        reactTarget && identity !== null
            ? new Set(
                  reactTarget.reactions
                      .filter((reaction) => reaction.uins.includes(identity))
                      .map((reaction) => reaction.emojiId),
              )
            : new Set<string>();

    return (
        <section aria-label="消息流" className="flex min-h-0 flex-1 flex-col">
            <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-2 py-2">
                {onBack && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="返回会话列表"
                        onClick={onBack}
                    >
                        <ArrowLeft className="size-4" aria-hidden="true" />
                    </Button>
                )}
                <img
                    src={mockAvatarUrl(conversation?.avatarUin ?? 0)}
                    alt=""
                    aria-hidden="true"
                    className="media-outline size-8 shrink-0 rounded-lg"
                />
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
                        {conversation && (
                            <span className="rounded border border-border/60 px-1 text-micro text-muted-foreground">
                                {KIND_LABELS[conversation.kind]}
                            </span>
                        )}
                        {group && (
                            <span className="text-xs text-muted-foreground tabular-nums">
                                {group.members.length} 人
                            </span>
                        )}
                        {membership === 'absent' && (
                            <span
                                role="status"
                                className="rounded bg-warning/15 px-1.5 py-0.5 text-xs text-warning-foreground"
                            >
                                bot 不在群内，消息不会送达
                            </span>
                        )}
                    </div>
                    <div
                        className="truncate font-mono text-micro text-muted-foreground"
                        data-conversation-key={conversationKey}
                    >
                        {conversationKey}
                    </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <HeaderToggle
                        label="只看 bot 消息"
                        active={onlyBot}
                        onChange={onOnlyBotChange}
                    />
                    <HeaderToggle
                        label="高亮 @Bot"
                        active={mentionHighlight}
                        onChange={onMentionHighlightChange}
                    />
                    <ConnectionInfoButton botUin={botUin} mediaBase={mediaBase} />
                    {onOpenInfo && (
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label="会话信息"
                            title="会话信息"
                            onClick={onOpenInfo}
                        >
                            <Info className="size-4" aria-hidden="true" />
                        </Button>
                    )}
                </div>
            </header>

            {actionError && (
                <div
                    role="alert"
                    className="flex shrink-0 items-start gap-2 border-b border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                    <span className="min-w-0 flex-1">{actionError}</span>
                    <button
                        type="button"
                        aria-label="关闭错误提示"
                        onClick={() => setActionError(null)}
                        className="shrink-0 rounded p-0.5 hover:bg-destructive/10"
                    >
                        <X className="size-3.5" aria-hidden="true" />
                    </button>
                </div>
            )}

            <ScrollArea className="min-h-0 flex-1" viewportRef={viewportRef}>
                <div ref={contentRef} className="flex flex-col gap-1 px-2 py-2">
                    {existence === 'no' && (
                        <div className="flex flex-col items-center gap-3 py-10 text-center">
                            <p className="text-sm text-muted-foreground">
                                会话不存在：<code className="font-mono">{conversationKey}</code>
                            </p>
                            <p className="text-xs text-muted-foreground">
                                请从会话列表中选择一个会话。
                            </p>
                            {onBack && (
                                <Button type="button" variant="outline" size="sm" onClick={onBack}>
                                    返回会话列表
                                </Button>
                            )}
                        </div>
                    )}
                    {existence !== 'no' && loadError && (
                        <div
                            role="alert"
                            className="flex flex-wrap items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
                        >
                            <span className="min-w-0 flex-1">加载消息失败：{loadError}</span>
                            <Button type="button" variant="outline" size="sm" onClick={reload}>
                                重试
                            </Button>
                        </div>
                    )}
                    {existence !== 'no' && !loadError && entries.length === 0 && (
                        <p className="py-10 text-center text-sm text-muted-foreground">
                            {isLoading || existence === 'unknown' ? '正在加载消息…' : '暂无消息'}
                        </p>
                    )}
                    {existence !== 'no' && entries.length > 0 && (
                        <ul className="flex flex-col gap-0.5">
                            {hasMore && (
                                <li className="py-1 text-center text-xs text-muted-foreground">
                                    {isLoading ? (
                                        <span className="inline-flex items-center gap-1.5">
                                            <LoaderCircle
                                                className="size-3.5 animate-spin"
                                                aria-hidden="true"
                                            />
                                            正在加载更早的消息…
                                        </span>
                                    ) : (
                                        '向上滚动加载更早的消息'
                                    )}
                                </li>
                            )}
                            {!hasMore && (
                                <li className="py-1 text-center text-micro text-muted-foreground/70">
                                    没有更早的消息
                                </li>
                            )}
                            {visible.length === 0 && (
                                <li className="py-6 text-center text-sm text-muted-foreground">
                                    没有 bot 发来的消息
                                </li>
                            )}
                            {visible.map((entry) => {
                                if (entry.kind === 'system') {
                                    return <SystemLine key={entry.id} entry={entry} />;
                                }

                                const mine = new Set(
                                    identity === null
                                        ? []
                                        : entry.reactions
                                              .filter((reaction) =>
                                                  reaction.uins.includes(identity),
                                              )
                                              .map((reaction) => reaction.emojiId),
                                );

                                return (
                                    <MessageRow
                                        key={entry.id}
                                        entry={entry}
                                        mention={
                                            mentionHighlight &&
                                            !entry.isBot &&
                                            mentionsBot(entry, botUin)
                                        }
                                        flash={flashId === entry.onebotMessageId}
                                        reduceMotion={reduceMotion}
                                        expanded={expandedIds.has(entry.id)}
                                        reacted={mine}
                                        operatorName={
                                            entry.recalledBy !== undefined
                                                ? uinDisplayName(world, groupId, entry.recalledBy)
                                                : null
                                        }
                                        mediaBase={mediaBase}
                                        renderQuote={renderQuote}
                                        resolveName={resolveName}
                                        onToggleExpanded={() => toggleExpanded(entry.id)}
                                        onContextMenu={onContextMenu(entry)}
                                        onOpenMenu={(rect) =>
                                            openMenu(
                                                entry,
                                                rect.right - MENU_WIDTH,
                                                rect.bottom + 4,
                                                false,
                                            )
                                        }
                                        onToggleReaction={(emojiId) =>
                                            void toggleReaction(entry, emojiId, mine.has(emojiId))
                                        }
                                        onPickReaction={() => setReactTarget(entry)}
                                        onReloadTruncated={reload}
                                    />
                                );
                            })}
                        </ul>
                    )}
                </div>
            </ScrollArea>

            {children}

            {menuTarget && (
                <MessageMenu
                    target={menuTarget}
                    onClose={() => setMenuTarget(null)}
                    conversationKey={conversationKey}
                    world={world}
                    botUin={botUin}
                    identity={identity}
                    mediaBase={mediaBase}
                    onReply={onReply}
                    onRecall={setRecallTarget}
                    onReact={setReactTarget}
                />
            )}
            <RecallDialog
                entry={recallTarget}
                onOpenChange={(open) => {
                    if (!open) {
                        setRecallTarget(null);
                    }
                }}
                conversationKey={conversationKey}
                world={world}
            />
            <ReactionDialog
                entry={reactTarget}
                onOpenChange={(open) => {
                    if (!open) {
                        setReactTarget(null);
                    }
                }}
                identity={identity}
                reacted={reactTargetMine}
            />
        </section>
    );
}
