import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
    Copy,
    ExternalLink,
    Hand,
    MessageSquareReply,
    Quote,
    FaceSlightlySmilingPlus,
    Star,
    Undo2,
} from 'lucide-react';
import { ContextMenuSurface, type ContextMenuPlacement } from '@/components/interior/context-menu';
import { Dropdown } from '@/components/interior/dropdown';
import { FaceGrid } from '@/components/ui/face-grid';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Modal } from '@/components/interior/modal';
import { useApi } from '@/lib/api';
import type { MockMessage, MockWorld } from '@/lib/api/mock-types';
import { cn, copyText } from '@/lib/utils';
import {
    findGroup,
    memberDisplayName,
    parseMockConversationKey,
    uinDisplayName,
} from './conversation';
import { elementsToCq } from './cq-code';
import { synthesizeOneBotEvent } from './onebot-event';
import { useChatAction } from './use-chat-action';

export interface MessageMenuTarget {
    entry: MockMessage;
    /** Viewport point to open at: the pointer, or the corner of the "⋯" button. */
    x: number;
    y: number;
    keyboard: boolean;
}

interface MenuItem {
    id: string;
    label: string;
    icon: typeof Copy;
    disabled?: boolean;
    reason?: string;
    destructive?: boolean;
}

const MENU_WIDTH = 232;
const EDGE = 8;
const NO_IDENTITY = '没有可用的发言身份';
const GROUP_ONLY = '仅群消息支持';

function item(
    id: string,
    label: string,
    icon: typeof Copy,
    disabledReason?: string | undefined,
): MenuItem {
    return {
        id,
        label,
        icon,
        ...(disabledReason ? { disabled: true, reason: disabledReason } : {}),
    };
}

interface MessageMenuProps {
    target: MessageMenuTarget;
    onClose: () => void;
    conversationKey: string;
    world: MockWorld | null;
    botUin: number;
    /** The uin the composer speaks as; reactions and pokes come from it. */
    identity: number | null;
    mediaBase: string | undefined;
    onReply: (entry: MockMessage) => void;
    onRecall: (entry: MockMessage) => void;
    onReact: (entry: MockMessage) => void;
}

/**
 * The right-click / "⋯" menu of one message. Mounted only while open, since
 * the surface portals into `body`; the dialogs it opens live in the stream so
 * they survive the menu closing.
 */
export function MessageMenu({
    target,
    onClose,
    conversationKey,
    world,
    botUin,
    identity,
    mediaBase,
    onReply,
    onRecall,
    onReact,
}: MessageMenuProps) {
    const api = useApi();
    const navigate = useNavigate();
    const run = useChatAction();
    const menuRef = useRef<HTMLDivElement>(null);
    const [placement, setPlacement] = useState<ContextMenuPlacement>(() => ({
        left: target.x,
        top: target.y,
        width: MENU_WIDTH,
        maxHeight: 640,
        transformOrigin: '0 0',
        visible: false,
    }));
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const { entry } = target;
    const ref = parseMockConversationKey(conversationKey);
    const isGroup = ref?.kind === 'group';
    const isTemp = ref?.kind === 'temp';
    const group = findGroup(world, isGroup && ref ? ref.groupId : undefined);
    const noIdentity = identity === null;

    useLayoutEffect(() => {
        const node = menuRef.current;

        if (!node) {
            return;
        }

        const rect = node.getBoundingClientRect();
        const left = Math.min(
            Math.max(EDGE, target.x),
            Math.max(EDGE, window.innerWidth - rect.width - EDGE),
        );
        const top = Math.min(
            Math.max(EDGE, target.y),
            Math.max(EDGE, window.innerHeight - rect.height - EDGE),
        );

        setPlacement({
            left,
            top,
            width: MENU_WIDTH,
            maxHeight: Math.max(120, window.innerHeight - EDGE * 2),
            transformOrigin: `${Math.min(target.x - left, rect.width / 2)}px ${Math.min(target.y - top, rect.height / 2)}px`,
            visible: true,
        });
    }, [target]);

    useLayoutEffect(() => {
        const onPointerDown = (event: PointerEvent) => {
            if (!menuRef.current?.contains(event.target as Node)) {
                onClose();
            }
        };

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
                return;
            }

            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                return;
            }

            const items = Array.from(
                menuRef.current?.querySelectorAll<HTMLButtonElement>(
                    '[role="menuitem"]:not(:disabled)',
                ) ?? [],
            );

            if (items.length === 0) {
                return;
            }

            event.preventDefault();
            const current = items.indexOf(document.activeElement as HTMLButtonElement);
            const next =
                event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? items.length - 1
                      : event.key === 'ArrowUp'
                        ? current <= 0
                            ? items.length - 1
                            : current - 1
                        : current < 0 || current === items.length - 1
                          ? 0
                          : current + 1;
            items[next]?.focus({ preventScroll: true });
        };

        if (target.keyboard) {
            menuRef.current
                ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
                ?.focus({ preventScroll: true });
        }

        document.addEventListener('pointerdown', onPointerDown, true);
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('scroll', onClose, true);
        window.addEventListener('resize', onClose);
        window.addEventListener('blur', onClose);

        return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('scroll', onClose, true);
            window.removeEventListener('resize', onClose);
            window.removeEventListener('blur', onClose);
        };
    }, [target.keyboard, onClose]);

    const perform = async (id: string, title: string, action: () => Promise<unknown>) => {
        setBusy(id);
        setError(null);

        const result = await run({ title, errorTitle: `${title}失败` }, action);

        setBusy(null);

        if (result.ok) {
            onClose();
        } else {
            setError(result.error);
        }
    };

    const copyTextValue = (id: string, label: string, text: string) =>
        perform(id, `复制${label}`, async () => {
            if (!(await copyText(text))) {
                throw new Error('浏览器拒绝写入剪贴板');
            }
        });

    const items: MenuItem[] = [
        item('reply', '回复', MessageSquareReply),
        item(
            'recall',
            entry.recalled ? '已撤回' : '撤回…',
            Undo2,
            entry.recalled
                ? '该消息已被撤回'
                : !isGroup && entry.isBot
                  ? '不能替 bot 撤回私聊消息；请让 bot 调用 delete_msg'
                  : undefined,
        ),
        item(
            'poke',
            '戳一戳',
            Hand,
            isTemp ? '临时会话不支持戳一戳' : noIdentity ? NO_IDENTITY : undefined,
        ),
        item(
            'react',
            '表情回应…',
            FaceSlightlySmilingPlus,
            !isGroup ? GROUP_ONLY : noIdentity ? NO_IDENTITY : undefined,
        ),
        item(
            'essence',
            entry.essence ? '取消精华' : '设为精华',
            Star,
            !isGroup ? GROUP_ONLY : entry.recalled ? '已撤回的消息不能设为精华' : undefined,
        ),
        item('copy-id', '复制 message_id', Copy),
        item('copy-cq', '复制 CQ 码', Quote),
        item('copy-event', '复制事件 JSON（近似）', Copy),
        item('debug', '在调试页查看活动', ExternalLink),
    ];

    const select = (chosen: MenuItem) => {
        if (chosen.disabled || busy) {
            return;
        }

        switch (chosen.id) {
            case 'reply':
                onReply(entry);
                onClose();
                return;
            case 'recall':
                onRecall(entry);
                onClose();
                return;
            case 'poke':
                if (identity === null) {
                    return;
                }

                void perform('poke', '发送戳一戳', () =>
                    api.mock.poke({
                        conversationKey,
                        fromUin: identity,
                        targetUin: entry.authorUin,
                    }),
                );
                return;
            case 'react':
                onReact(entry);
                onClose();
                return;

            case 'essence': {
                if (!isGroup) {
                    return;
                }

                const operatorUin =
                    identity !== null && group?.members.some((member) => member.uin === identity)
                        ? identity
                        : group?.ownerUin;

                if (operatorUin === undefined) {
                    setError('群数据尚未加载，无法确定操作者');
                    return;
                }

                const title = entry.essence ? '取消精华' : '设为精华';
                void perform(title, title, () =>
                    api.mock.setEssence(entry.id, { operatorUin, set: !entry.essence }),
                );
                return;
            }

            case 'copy-id':
                void copyTextValue('copy-id', ' message_id', String(entry.onebotMessageId));
                return;
            case 'copy-cq':
                void copyTextValue('copy-cq', ' CQ 码', elementsToCq(entry.elements));
                return;
            case 'copy-event':
                void copyTextValue(
                    'copy-event',
                    '事件 JSON',
                    JSON.stringify(
                        synthesizeOneBotEvent(entry, { botUin, groupName: group?.name, mediaBase }),
                        null,
                        2,
                    ),
                );
                return;
            case 'debug':
                void navigate({ to: '/debug', search: { conversation: conversationKey } });
                onClose();
                return;
        }
    };

    return (
        <ContextMenuSurface
            openKey={entry.id}
            menuRef={menuRef}
            label="消息操作"
            placement={placement}
        >
            <div className="flex flex-col gap-0.5">
                {items.map((action) => (
                    <button
                        key={action.id}
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        disabled={action.disabled || busy !== null}
                        aria-busy={busy === action.id || undefined}
                        title={action.disabled ? action.reason : undefined}
                        onClick={() => select(action)}
                        className={cn(
                            'flex items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] outline-none transition-colors',
                            'hover:bg-accent focus-visible:bg-accent disabled:cursor-not-allowed disabled:opacity-50',
                            action.id === 'recall' ? 'text-destructive' : 'text-popover-foreground',
                        )}
                    >
                        <action.icon className="size-4 shrink-0" aria-hidden="true" />
                        <span className="flex-1">{action.label}</span>
                        {busy === action.id && (
                            <span className="text-xs text-muted-foreground">处理中…</span>
                        )}
                    </button>
                ))}
            </div>
            {error && (
                <div
                    role="alert"
                    className="mx-2 mt-1 rounded-md bg-destructive/10 px-2 py-1.5 text-xs text-destructive"
                >
                    {error}
                </div>
            )}
        </ContextMenuSurface>
    );
}

interface RecallDialogProps {
    entry: MockMessage | null;
    onOpenChange: (open: boolean) => void;
    conversationKey: string;
    world: MockWorld | null;
}

/**
 * Recall confirmation. In a group the operator is whoever the tester picks
 * (the author by default) because the bot sees it in the notice; the backend
 * still refuses an operator who cannot recall the author's message.
 */
export function RecallDialog({ entry, onOpenChange, conversationKey, world }: RecallDialogProps) {
    const api = useApi();
    const [value, setValue] = useState('');

    const ref = parseMockConversationKey(conversationKey);
    const isGroup = ref?.kind === 'group';
    const group = findGroup(world, isGroup && ref ? ref.groupId : undefined);
    const members = group?.members ?? [];
    const authorIsMember = members.some((member) => member.uin === entry?.authorUin);
    const effective = value || String(authorIsMember ? entry?.authorUin : (group?.ownerUin ?? ''));

    return (
        <ConfirmDialog
            open={entry !== null}
            onOpenChange={onOpenChange}
            title="撤回消息"
            description={
                isGroup
                    ? 'bot 会收到 group_recall 事件；操作者决定事件里的 operator。'
                    : ref?.kind === 'temp'
                      ? '临时会话的撤回只在测试端记录，不会通知 bot。'
                      : 'bot 会收到 friend_recall 事件。'
            }
            confirmText="撤回"
            destructive
            confirmDisabled={isGroup && effective === ''}
            activity={{ title: '撤回消息', errorTitle: '撤回失败' }}
            onConfirm={async () => {
                if (!entry) {
                    throw new Error('没有要撤回的消息');
                }

                await api.mock.recall(
                    entry.id,
                    isGroup && effective !== '' ? Number(effective) : undefined,
                );
            }}
            content={
                isGroup ? (
                    <label className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">操作者</span>
                        <Dropdown
                            label="操作者"
                            value={effective}
                            onChange={setValue}
                            items={members.map((member) => ({
                                value: String(member.uin),
                                label: memberDisplayName(member),
                                hint:
                                    member.role === 'owner'
                                        ? '群主'
                                        : member.role === 'admin'
                                          ? '管理员'
                                          : undefined,
                            }))}
                            placeholder={members.length === 0 ? '成员尚未加载' : '选择操作者'}
                            className="w-full"
                        />
                        <span className="text-xs text-muted-foreground">
                            {uinDisplayName(world, ref?.groupId, Number(effective || 0))} 撤回{' '}
                            {uinDisplayName(world, ref?.groupId, entry?.authorUin ?? 0)} 的消息
                        </span>
                    </label>
                ) : null
            }
        />
    );
}

interface ReactionDialogProps {
    entry: MockMessage | null;
    onOpenChange: (open: boolean) => void;
    /** The uin the composer speaks as. */
    identity: number | null;
    /** Emoji ids the identity already put on the entry. */
    reacted: ReadonlySet<string>;
}

/** Picks a QQ face and adds or removes the identity's reaction with it. */
export function ReactionDialog({ entry, onOpenChange, identity, reacted }: ReactionDialogProps) {
    const api = useApi();
    const run = useChatAction();
    const [emojiId, setEmojiId] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const already = emojiId !== '' && reacted.has(emojiId);

    const submit = async () => {
        if (!entry || identity === null || !emojiId) {
            return;
        }

        setBusy(true);
        setError(null);
        const result = await run(
            { title: already ? '取消表情回应' : '添加表情回应', errorTitle: '表情回应失败' },
            () => api.mock.react(entry.id, { uin: identity, emojiId, add: !already }),
        );
        setBusy(false);

        if (result.ok) {
            onOpenChange(false);
        } else {
            setError(result.error);
        }
    };

    return (
        <Modal
            open={entry !== null}
            onClose={() => onOpenChange(false)}
            title="表情回应"
            description="选择一个 QQ 表情；再次选择同一表情会取消该回应。"
            maxWidth={520}
            footer={
                <>
                    <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                        取消
                    </Button>
                    <Button
                        type="button"
                        variant={already ? 'outline' : 'default'}
                        disabled={busy || !emojiId}
                        onClick={() => void submit()}
                    >
                        {busy ? '处理中…' : already ? '取消回应' : '添加回应'}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-3">
                <FaceGrid value={emojiId} onChange={setEmojiId} />
                {error && (
                    <div
                        role="alert"
                        className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
                    >
                        {error}
                    </div>
                )}
            </div>
        </Modal>
    );
}
