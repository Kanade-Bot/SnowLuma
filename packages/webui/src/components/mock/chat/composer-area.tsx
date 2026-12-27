import { useMemo, useRef, useState } from 'react';
import { AtSign, LoaderCircle, Send, Upload, X } from 'lucide-react';
import { SegmentedControl } from '@/components/interior/segmented-control';
import { DropdownSelect } from '@/components/ui/dropdown-select';
import { Picker } from '@/components/ui/picker';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
    MessageBuilder,
    newSeg,
    toOneBot,
    validateSegs,
    type Seg,
} from '@/components/debug/message-builder';
import { useApi } from '@/lib/api';
import { mockAvatarUrl } from '@/lib/api/mock-types';
import type {
    MockConversation,
    MockMedia,
    MockMessage,
    MockRole,
    MockSendMessageInput,
    MockWorld,
} from '@/lib/api/mock-types';
import { cn } from '@/lib/utils';
import { conversationRef, entryAuthorName, entryPreview } from './conversation';
import {
    ROLE_OVERRIDE_OPTIONS,
    describeIdentity,
    identityOptions,
    roleOverrideLabel,
} from './identity';
import { buildSimpleContent, mentionTargets, sendInputFrom } from './simple-content';
import { useChatAction } from './use-chat-action';

type ComposerMode = 'simple' | 'advanced';

const MODES: Array<{ value: ComposerMode; label: string }> = [
    { value: 'simple', label: '简单' },
    { value: 'advanced', label: '高级' },
];

/** Segment kind and name for an uploaded file, from what the server sniffed. */
export function segmentForMedia(media: MockMedia): {
    kind: 'image' | 'record' | 'video' | 'file';
    name: string;
} {
    const mime = media.mime.toLowerCase();

    return {
        kind: mime.startsWith('image/')
            ? 'image'
            : mime.startsWith('audio/')
              ? 'record'
              : mime.startsWith('video/')
                ? 'video'
                : 'file',
        name: media.fileName,
    };
}

export interface ComposerAreaProps {
    conversation: MockConversation;
    conversationKey: string;
    world: MockWorld | null;
    botUin: number;
    identity: number;
    onIdentityChange: (uin: number) => void;
    roleOverride: 'none' | MockRole;
    onRoleOverrideChange: (next: 'none' | MockRole) => void;
    replyTarget: MockMessage | null;
    onClearReply: () => void;
    /** Why nothing can be sent here, when it cannot; the composer stays visible but inert. */
    disabledReason: string | null;
    onSent: (entry: MockMessage) => void;
}

/** Identity switcher above the two-mode composer. Keyed by conversation by the page, so every chat has its own draft. */
export function ComposerArea({
    conversation,
    conversationKey,
    world,
    botUin,
    identity,
    onIdentityChange,
    roleOverride,
    onRoleOverrideChange,
    replyTarget,
    onClearReply,
    disabledReason,
    onSent,
}: ComposerAreaProps) {
    const api = useApi();
    const run = useChatAction();
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const builderRef = useRef<HTMLDivElement | null>(null);
    const [mode, setMode] = useState<ComposerMode>('simple');
    const [draft, setDraft] = useState('');
    const [autoEscape, setAutoEscape] = useState(false);
    const [segments, setSegments] = useState<Seg[]>([]);
    const [sending, setSending] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const ref = conversationRef(conversation);
    const isGroup = ref?.kind === 'group';
    const options = useMemo(() => identityOptions(conversation, world), [conversation, world]);
    const mentions = useMemo(() => mentionTargets(world, ref), [world, ref]);
    const described = describeIdentity(identity, conversation, world, roleOverride);
    const botNickname =
        world?.users.find((user) => user.uin === botUin)?.nickname ?? `bot ${botUin}`;
    const composerDisabled = disabledReason !== null;
    const empty = mode === 'simple' ? draft.trim() === '' : segments.length === 0;

    const send = async () => {
        if (composerDisabled || sending) {
            return;
        }

        setError(null);
        const base = {
            authorUin: identity,
            ...(replyTarget ? { replyTo: replyTarget.id } : {}),
            ...(isGroup && roleOverride !== 'none' ? { senderRole: roleOverride } : {}),
        };

        if (mode === 'simple') {
            const content = buildSimpleContent({ text: draft, autoEscape, mentions });

            if (content.kind === 'empty') {
                setError('消息内容为空');
                return;
            }

            if (content.kind === 'invalid') {
                setError(content.error);
                return;
            }

            const input = sendInputFrom(content, base);

            if (input && (await submit(input))) {
                setDraft('');
            }

            return;
        }

        if (segments.length === 0) {
            setError('消息内容为空');
            return;
        }

        const problem = validateSegs(segments);

        if (problem) {
            setError(problem);
            return;
        }

        if (await submit({ ...base, content: toOneBot(segments) })) {
            setSegments([]);
        }
    };

    /** Sends one message; false keeps the draft because the request failed. */
    const submit = async (input: MockSendMessageInput): Promise<boolean> => {
        setSending(true);
        const result = await run(
            { title: '发送消息', successTitle: '消息已发送', errorTitle: '发送失败' },
            () => api.mock.sendMessage(conversationKey, input),
        );
        setSending(false);

        if (!result.ok) {
            setError(result.error);
            return false;
        }

        onClearReply();
        onSent(result.value.entry);
        return true;
    };

    const onTextareaKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.key !== 'Enter' || event.shiftKey) {
            return;
        }

        // Enter confirms an IME candidate; only a plain Enter sends.
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
            return;
        }

        event.preventDefault();
        void send();
    };

    /**
     * The builder's "添加段" menu is absolutely positioned inside this scroll box, so
     * when the button sits at the bottom edge the menu opens below the fold. The
     * builder owns that menu, so the only lever is following the click to the new bottom.
     */
    const revealBuilderMenu = (event: React.MouseEvent<HTMLDivElement>) => {
        const target = event.target instanceof HTMLElement ? event.target : null;

        if (!target?.closest('button') || !target.textContent?.includes('添加段')) {
            return;
        }

        const box = builderRef.current;

        if (box) {
            requestAnimationFrame(() => {
                box.scrollTop = box.scrollHeight;
            });
        }
    };

    const atBot = () => {
        if (mode === 'simple') {
            const token = `@${botNickname} `;
            setDraft(
                (current) => (current && !/\s$/.test(current) ? `${current} ` : current) + token,
            );
            textareaRef.current?.focus();
            return;
        }

        setSegments((current) => [...current, { ...newSeg('at'), qq: String(botUin) }]);
    };

    const upload = async (file: File) => {
        setUploading(true);
        setError(null);
        const result = await run(
            { title: `上传 ${file.name}`, successTitle: '上传完成', errorTitle: '上传失败' },
            () => api.mock.uploadMedia(file),
        );
        setUploading(false);

        if (!result.ok) {
            setError(result.error);
            return;
        }

        const media = result.value.media;
        const { kind, name } = segmentForMedia(media);
        setSegments((current) => [
            ...current,
            kind === 'file'
                ? { ...newSeg('file'), file: media.source, name }
                : { ...newSeg(kind), file: media.source },
        ]);
    };

    return (
        <div className="flex shrink-0 flex-col gap-2 border-t border-border/60 p-3">
            <div className="flex flex-wrap items-center gap-2" data-identity={identity}>
                <span className="text-xs font-medium text-muted-foreground">以谁的身份发言</span>
                {isGroup ? (
                    <Picker
                        ariaLabel="选择发言身份"
                        value={String(identity)}
                        onChange={(next) => onIdentityChange(Number(next))}
                        options={options.map((option) => ({
                            value: String(option.uin),
                            label: option.member ? option.name : `${option.name}（不是成员）`,
                            sub: String(option.uin),
                            avatar: mockAvatarUrl(option.uin),
                        }))}
                        placeholder="选择身份…"
                        className="min-w-40 flex-1 sm:max-w-xs"
                        validateRaw={(raw) => /^\d{5,10}$/.test(raw)}
                    />
                ) : (
                    <span className="inline-flex items-center gap-2 text-sm text-foreground">
                        <img
                            src={described.avatar}
                            alt=""
                            aria-hidden="true"
                            className="media-outline size-6 rounded-full"
                        />
                        {described.name}
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            {identity}
                        </span>
                    </span>
                )}
                <span className="text-xs text-muted-foreground">
                    群内角色：{described.roleText}
                </span>
                {isGroup && (
                    <DropdownSelect
                        ariaLabel="角色覆盖"
                        value={roleOverride}
                        options={ROLE_OVERRIDE_OPTIONS.map((option) => ({
                            value: option.value,
                            label: option.value === 'none' ? option.label : `覆盖为${option.label}`,
                        }))}
                        onChange={onRoleOverrideChange}
                    />
                )}
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={atBot}
                    disabled={composerDisabled}
                    title={`插入一条 @${botNickname}`}
                >
                    <AtSign className="size-3.5" aria-hidden="true" />
                    @Bot
                </Button>
                <div className="ml-auto">
                    <SegmentedControl
                        label="输入模式"
                        options={MODES}
                        value={mode}
                        onValueChange={(next) => setMode(next as ComposerMode)}
                    />
                </div>
            </div>

            {replyTarget && (
                <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-xs">
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        回复{' '}
                        <span className="font-medium text-foreground">
                            {entryAuthorName(replyTarget)}
                        </span>
                        ：{entryPreview(replyTarget)}
                    </span>
                    <button
                        type="button"
                        aria-label="取消回复"
                        onClick={onClearReply}
                        className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                        <X className="size-3.5" aria-hidden="true" />
                    </button>
                </div>
            )}

            {disabledReason && (
                <p
                    role="status"
                    className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning-foreground"
                >
                    {disabledReason}
                </p>
            )}

            {mode === 'simple' ? (
                <div className="flex flex-col gap-1.5">
                    <Textarea
                        ref={textareaRef}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={onTextareaKeyDown}
                        placeholder="输入消息；Enter 发送，Shift+Enter 换行。支持 @昵称、粘贴 OneBot 段数组 JSON 或 CQ 码。"
                        aria-label="消息内容"
                        rows={3}
                        className="min-h-20 resize-y"
                    />
                    <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                            <input
                                type="checkbox"
                                checked={autoEscape}
                                onChange={(event) => setAutoEscape(event.target.checked)}
                                className="size-3.5 accent-primary"
                            />
                            按原文发送（不解析 @昵称、段数组 JSON 与 CQ 码）
                        </label>
                        <span className="ml-auto inline-flex items-center gap-2">
                            {roleOverride !== 'none' && isGroup && (
                                <span className="text-xs text-muted-foreground">
                                    将以 {roleOverrideLabel(roleOverride)} 角色发送
                                </span>
                            )}
                            <Button
                                type="button"
                                onClick={() => void send()}
                                disabled={composerDisabled || sending || empty}
                            >
                                {sending ? (
                                    <LoaderCircle
                                        className="size-4 animate-spin"
                                        aria-hidden="true"
                                    />
                                ) : (
                                    <Send className="size-4" aria-hidden="true" />
                                )}
                                发送
                            </Button>
                        </span>
                    </div>
                </div>
            ) : (
                <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <input
                            ref={fileInputRef}
                            type="file"
                            className="sr-only"
                            aria-label="上传媒体文件"
                            onChange={(event) => {
                                const file = event.target.files?.[0];

                                if (file) {
                                    void upload(file);
                                }

                                event.target.value = '';
                            }}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={uploading || composerDisabled}
                            onClick={() => fileInputRef.current?.click()}
                            title="文件先存入 mock 媒体库，再以它的地址作为段的 file 字段发送"
                        >
                            {uploading ? (
                                <LoaderCircle
                                    className="size-3.5 animate-spin"
                                    aria-hidden="true"
                                />
                            ) : (
                                <Upload className="size-3.5" aria-hidden="true" />
                            )}
                            上传图片 / 语音 / 视频 / 文件
                        </Button>
                        <span className="text-xs text-muted-foreground">
                            高级模式可拼装任意段；回复通过「回复」按钮设置。
                        </span>
                        <Button
                            type="button"
                            className="ml-auto"
                            onClick={() => void send()}
                            disabled={composerDisabled || sending || empty}
                        >
                            {sending ? (
                                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                            ) : (
                                <Send className="size-4" aria-hidden="true" />
                            )}
                            发送
                        </Button>
                    </div>
                    <div
                        ref={builderRef}
                        onClick={revealBuilderMenu}
                        className={cn(
                            'max-h-[min(18rem,35dvh)] overflow-y-auto overscroll-contain rounded-lg',
                            disabledReason && 'opacity-60',
                        )}
                    >
                        <MessageBuilder
                            segments={segments}
                            onChange={setSegments}
                            uin={String(botUin)}
                            groupId={
                                isGroup && conversation.groupId !== undefined
                                    ? String(conversation.groupId)
                                    : ''
                            }
                        />
                    </div>
                </div>
            )}

            {error && (
                <p
                    role="alert"
                    className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                    {error}
                </p>
            )}
        </div>
    );
}
