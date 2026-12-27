import { ChevronDown, Ellipsis, Plus, Star } from 'lucide-react';
import type { ReactNode } from 'react';
import { MockElementView } from '@/components/mock/mock-elements';
import { JsonTree } from '@/components/ui/json-tree';
import { formatMockTime, mockAvatarUrl } from '@/lib/api/mock-types';
import type { MockMessage, MockSystemLine } from '@/lib/api/mock-types';
import type { MessageElement } from '@/lib/api/mock-element';
import { cn } from '@/lib/utils';
import { entryAuthorName, roleLabel } from './conversation';
import { elementsToOneBotSegments } from './onebot-event';

const FACE_URL = 'https://qzonestyle.gtimg.cn/qzone/em/e{id}.png';

/** A tester-side line the bot never receives; centred, grey and inert. */
export function SystemLine({ entry }: { entry: MockSystemLine }) {
    return (
        <li
            data-entry-id={entry.id}
            className="flex flex-wrap items-baseline justify-center gap-x-2 px-4 py-1 text-center text-xs text-muted-foreground"
        >
            <time dateTime={new Date(entry.time * 1000).toISOString()} className="tabular-nums">
                {formatMockTime(entry.time)}
            </time>
            <span>{entry.text}</span>
        </li>
    );
}

export interface MessageRowProps {
    entry: MockMessage;
    /** Highlighted because an `at` element targets the bot and the tester left that highlight on. */
    mention: boolean;
    /** Ring from a `?highlight=` deep link; fades once cleared. */
    flash: boolean;
    reduceMotion: boolean;
    expanded: boolean;
    /** Emoji ids the current identity already added. */
    reacted: ReadonlySet<string>;
    operatorName: string | null;
    mediaBase: string | undefined;
    renderQuote: (element: MessageElement) => ReactNode;
    /** Names `at` elements that carry only a uin (bot-sent segments have no text). */
    resolveName?: (uin: number) => string | undefined;
    onToggleExpanded: () => void;
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => void;
    onOpenMenu: (anchor: { left: number; right: number; top: number; bottom: number }) => void;
    onToggleReaction: (emojiId: string) => void;
    onPickReaction: () => void;
    onReloadTruncated: () => void;
}

/** One message: virtual users on the left, the bot on the right with an accent bubble. */
export function MessageRow({
    entry,
    mention,
    flash,
    reduceMotion,
    expanded,
    reacted,
    operatorName,
    mediaBase,
    renderQuote,
    resolveName,
    onToggleExpanded,
    onContextMenu,
    onOpenMenu,
    onToggleReaction,
    onPickReaction,
    onReloadTruncated,
}: MessageRowProps) {
    const side = entry.isBot ? 'bot' : 'user';
    const reactions = entry.reactions.filter((reaction) => reaction.uins.length > 0);

    return (
        <li
            // Keeps the app-wide custom context menu away so the row's own menu opens.
            data-context-menu="native"
            data-entry-id={entry.id}
            data-onebot-message-id={entry.onebotMessageId}
            data-side={side}
            data-mention={mention ? 'true' : undefined}
            data-flash={flash ? 'true' : undefined}
            className={cn(
                'group flex flex-col gap-1 rounded-xl px-3 py-1.5 transition-[background-color,box-shadow] duration-700',
                side === 'bot' ? 'items-end' : 'items-start',
                flash && 'bg-primary/10 ring-2 ring-primary',
                mention && !flash && 'bg-warning/5 ring-1 ring-warning/60',
                reduceMotion && 'transition-none',
            )}
        >
            <div
                className={cn('flex max-w-full items-center gap-1.5 text-xs text-muted-foreground')}
            >
                {side === 'user' && (
                    <img
                        src={mockAvatarUrl(entry.authorUin)}
                        alt=""
                        aria-hidden="true"
                        className="media-outline size-5 shrink-0 rounded-full"
                    />
                )}
                <span className="font-medium text-foreground">{entryAuthorName(entry)}</span>
                {entry.author?.role && (
                    <span className="rounded border border-border/60 px-1 text-micro">
                        {roleLabel(entry.author.role)}
                    </span>
                )}
                {entry.isBot && (
                    <span className="rounded bg-primary/15 px-1 text-micro text-primary">bot</span>
                )}
                {entry.essence && (
                    <span
                        className="inline-flex items-center gap-0.5 text-warning"
                        title={
                            entry.essenceBy !== undefined
                                ? `精华消息（由 ${entry.essenceBy} 设为精华）`
                                : '精华消息'
                        }
                    >
                        <Star className="size-3.5" aria-hidden="true" />
                        <span className="sr-only">精华消息</span>
                    </span>
                )}
                <time dateTime={new Date(entry.time * 1000).toISOString()} className="tabular-nums">
                    {formatMockTime(entry.time)}
                </time>
                <span className="ml-auto flex items-center gap-0.5">
                    <button
                        type="button"
                        onClick={(event) => onOpenMenu(event.currentTarget.getBoundingClientRect())}
                        aria-label="消息操作"
                        title="消息操作"
                        className="rounded-md p-1 text-muted-foreground/70 outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40"
                    >
                        <Ellipsis className="size-4" aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        onClick={onToggleExpanded}
                        aria-expanded={expanded}
                        aria-label={expanded ? '收起原始数据' : '展开原始数据'}
                        title="原始数据"
                        className="rounded-md p-1 text-muted-foreground/70 outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40"
                    >
                        <ChevronDown
                            className={cn('size-4 transition-transform', expanded && 'rotate-180')}
                            aria-hidden="true"
                        />
                    </button>
                </span>
            </div>

            <div
                className={cn(
                    'w-fit max-w-[85%] rounded-2xl border px-3 py-2 text-left text-sm shadow-xs',
                    side === 'bot' ? 'border-primary/30 bg-primary/10' : 'border-border/60 bg-card',
                )}
                onContextMenu={onContextMenu}
            >
                {entry.recalled ? (
                    <p className="italic text-muted-foreground" data-recalled="true">
                        已撤回
                        {operatorName && <span className="not-italic">（{operatorName}）</span>}
                    </p>
                ) : (
                    <MockElementView
                        elements={entry.elements}
                        missingMedia={entry.missingMedia}
                        renderQuote={renderQuote}
                        resolveName={resolveName}
                    />
                )}
                {entry.truncated && (
                    <p className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-warning/10 px-2 py-1.5 text-xs text-warning-foreground">
                        实时推送的帧过大，这里只显示了占位元素。
                        <button
                            type="button"
                            onClick={onReloadTruncated}
                            className="rounded-md border border-border/60 bg-card px-2 py-0.5 text-xs text-foreground hover:bg-accent"
                        >
                            重新加载完整消息
                        </button>
                    </p>
                )}
            </div>

            {(reactions.length > 0 || !entry.recalled) && (
                <div
                    className={cn(
                        'flex flex-wrap items-center gap-1',
                        side === 'bot' && 'justify-end',
                    )}
                >
                    {reactions.map((reaction) => {
                        const mine = reacted.has(reaction.emojiId);

                        return (
                            <button
                                key={reaction.emojiId}
                                type="button"
                                onClick={() => onToggleReaction(reaction.emojiId)}
                                aria-pressed={mine}
                                aria-label={`${mine ? '取消' : '添加'}表情回应 ${reaction.emojiId}（${reaction.uins.length} 人）`}
                                title={`${reaction.uins.length} 人回应：${reaction.uins.join(', ')}`}
                                className={cn(
                                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/40',
                                    mine
                                        ? 'border-primary/50 bg-primary/15 text-primary'
                                        : 'border-border/60 bg-background/60 text-muted-foreground hover:bg-accent',
                                )}
                            >
                                {/^\d+$/.test(reaction.emojiId) ? (
                                    <img
                                        src={FACE_URL.replace('{id}', reaction.emojiId)}
                                        alt=""
                                        aria-hidden="true"
                                        className="size-4"
                                        loading="lazy"
                                        referrerPolicy="no-referrer"
                                    />
                                ) : (
                                    <span aria-hidden="true">{reaction.emojiId}</span>
                                )}
                                <span className="tabular-nums">{reaction.uins.length}</span>
                            </button>
                        );
                    })}
                    {!entry.recalled && (
                        <button
                            type="button"
                            onClick={onPickReaction}
                            aria-label="添加表情回应"
                            title="添加表情回应"
                            className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-border/70 px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40"
                        >
                            <Plus className="size-3" aria-hidden="true" />
                            回应
                        </button>
                    )}
                </div>
            )}

            {expanded && (
                <div
                    className={cn(
                        'w-full max-w-[48rem] rounded-xl border border-border/60 bg-muted/30 p-3 text-left',
                    )}
                >
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-xs">
                        <dt className="text-muted-foreground">message_id</dt>
                        <dd className="tabular-nums" data-field="message_id">
                            {entry.onebotMessageId}
                        </dd>
                        <dt className="text-muted-foreground">msgSeq</dt>
                        <dd className="tabular-nums">{entry.msgSeq}</dd>
                        {entry.ntMsgSeq !== undefined && (
                            <>
                                <dt className="text-muted-foreground">ntMsgSeq</dt>
                                <dd className="tabular-nums">{entry.ntMsgSeq}</dd>
                            </>
                        )}
                        {entry.clientSeq !== undefined && (
                            <>
                                <dt className="text-muted-foreground">clientSeq</dt>
                                <dd className="tabular-nums">{entry.clientSeq}</dd>
                            </>
                        )}
                        <dt className="text-muted-foreground">msgId</dt>
                        <dd className="tabular-nums">{entry.msgId}</dd>
                        <dt className="text-muted-foreground">mock id</dt>
                        <dd className="break-all">{entry.id}</dd>
                    </dl>
                    <p className="mt-3 text-xs font-medium text-muted-foreground">原始元素</p>
                    <JsonTree data={entry.elements} maxHeight="16rem" className="mt-1" />
                    <p className="mt-3 text-xs font-medium text-muted-foreground">
                        OneBot 段（近似：由原始元素在浏览器端推导，媒体地址可能与真实事件不同）
                    </p>
                    <JsonTree
                        data={elementsToOneBotSegments(entry.elements, { mediaBase })}
                        maxHeight="16rem"
                        className="mt-1"
                    />
                </div>
            )}
        </li>
    );
}
