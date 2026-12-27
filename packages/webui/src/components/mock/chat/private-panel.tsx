import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useApi } from '@/lib/api';
import { mockAvatarUrl } from '@/lib/api/mock-types';
import type { MockConversation, MockWorld } from '@/lib/api/mock-types';
import { conversationRef } from './conversation';
import { useChatAction } from './use-chat-action';

const LIKE_MIN = 1;
const LIKE_MAX = 20;

/** `times` for a profile-like event; a Chinese reason when the input is not a 1–20 integer. */
export function parseLikeTimes(raw: string): number | string {
    const value = Number(raw);

    if (raw.trim() === '' || !Number.isSafeInteger(value) || value < LIKE_MIN || value > LIKE_MAX) {
        return `点赞次数必须是 ${LIKE_MIN}～${LIKE_MAX} 的整数`;
    }

    return value;
}

interface PrivatePanelProps {
    conversation: MockConversation;
    world: MockWorld | null;
    botUin: number;
}

/** Right column for a private (or temp) chat: the peer's profile and the events a friend can trigger. */
export function PrivatePanel({ conversation, world, botUin }: PrivatePanelProps) {
    const api = useApi();
    const run = useChatAction();
    const ref = conversationRef(conversation);
    const peerUin = ref?.kind === 'private' || ref?.kind === 'temp' ? ref.peerUin : undefined;
    const peer =
        peerUin === undefined ? undefined : world?.users.find((user) => user.uin === peerUin);
    const [remark, setRemark] = useState<string | null>(null);
    const [likes, setLikes] = useState('10');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [removeOpen, setRemoveOpen] = useState(false);

    const act = async (title: string, action: () => Promise<unknown>) => {
        setBusy(true);
        setError(null);
        const result = await run({ title, errorTitle: `${title}失败` }, action);
        setBusy(false);

        if (!result.ok) {
            setError(result.error);
        }
    };

    if (peerUin === undefined) {
        return <p className="px-1 text-sm text-muted-foreground">这个会话没有对方账号。</p>;
    }

    if (!peer) {
        return (
            <p className="px-1 text-sm text-muted-foreground">
                {world ? `用户 ${peerUin} 不存在于 mock 世界中。` : '用户信息尚未加载。'}
            </p>
        );
    }

    const isTemp = ref?.kind === 'temp';

    const submitLikes = () => {
        const times = parseLikeTimes(likes);

        if (typeof times === 'string') {
            setError(times);
            return;
        }

        void act('名片点赞', () => api.mock.profileLike({ fromUin: peer.uin, times }));
    };

    return (
        <div className="flex flex-col gap-4 p-3" data-peer-uin={peer.uin}>
            <section className="flex flex-col gap-2">
                <div className="flex items-start gap-3">
                    <img
                        src={mockAvatarUrl(peer.uin)}
                        alt=""
                        aria-hidden="true"
                        className="media-outline size-12 shrink-0 rounded-lg"
                    />
                    <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-foreground">
                            {peer.nickname}
                        </h3>
                        <div className="font-mono text-xs text-muted-foreground tabular-nums">
                            {peer.uin}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-secondary px-1.5 text-micro text-secondary-foreground">
                                {peer.isFriend ? '好友' : '非好友'}
                            </span>
                            {isTemp && ref?.kind === 'temp' && (
                                <span className="rounded border border-border/60 px-1.5 text-micro text-muted-foreground">
                                    临时会话 · 群 {ref.groupId}
                                </span>
                            )}
                            <span className="text-xs text-muted-foreground tabular-nums">
                                等级 {peer.level}
                            </span>
                        </div>
                    </div>
                </div>
                {peer.sign && <p className="text-xs text-muted-foreground">签名：{peer.sign}</p>}
                <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                        备注（仅 bot 可见）
                    </span>
                    <div className="flex gap-2">
                        <Input
                            value={remark ?? peer.remark}
                            onChange={(event) => setRemark(event.target.value)}
                            placeholder="留空表示无备注"
                            maxLength={256}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                                void act('修改备注', () =>
                                    api.mock.updateUser(peer.uin, {
                                        remark: remark ?? peer.remark,
                                    }),
                                )
                            }
                        >
                            保存
                        </Button>
                    </div>
                </label>
                {!peer.isFriend && (
                    <div>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => void act('添加好友', () => api.mock.addFriend(peer.uin))}
                        >
                            加为好友
                        </Button>
                    </div>
                )}
            </section>

            <section className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">事件</span>
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        title="bot 收到 friend_input_status（eventType = 1）"
                        onClick={() =>
                            void act('正在输入', () =>
                                api.mock.inputStatus({ peerUin: peer.uin, eventType: 1 }),
                            )
                        }
                    >
                        正在输入
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        title="bot 收到 friend_input_status（eventType = 3）"
                        onClick={() =>
                            void act('正在录音', () =>
                                api.mock.inputStatus({ peerUin: peer.uin, eventType: 3 }),
                            )
                        }
                    >
                        正在录音
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || isTemp}
                        title={isTemp ? '临时会话不支持戳一戳' : 'bot 收到 friend_poke'}
                        onClick={() =>
                            void act('戳一戳', () =>
                                api.mock.poke({
                                    conversationKey: conversation.key,
                                    fromUin: peer.uin,
                                    targetUin: botUin,
                                }),
                            )
                        }
                    >
                        戳一戳
                    </Button>
                </div>
                <div className="flex items-center gap-2">
                    <Input
                        type="number"
                        inputMode="numeric"
                        min={LIKE_MIN}
                        max={LIKE_MAX}
                        value={likes}
                        onChange={(event) => setLikes(event.target.value)}
                        aria-label="点赞次数"
                        className="w-24"
                    />
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        title="bot 收到 friend_profile_like"
                        onClick={submitLikes}
                    >
                        名片点赞
                    </Button>
                    <span className="text-xs text-muted-foreground tabular-nums">
                        {LIKE_MIN}～{LIKE_MAX} 次
                    </span>
                </div>
            </section>

            {peer.isFriend && (
                <section className="flex flex-col gap-2 border-t border-border/60 pt-3">
                    <span className="text-xs font-medium text-muted-foreground">危险操作</span>
                    <div>
                        <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={busy}
                            onClick={() => setRemoveOpen(true)}
                        >
                            删除好友
                        </Button>
                    </div>
                </section>
            )}

            {error && (
                <p
                    role="alert"
                    className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                    {error}
                </p>
            )}

            <ConfirmDialog
                open={removeOpen}
                onOpenChange={setRemoveOpen}
                title="删除好友"
                description={`删除后 ${peer.nickname} 不再是 bot 的好友；bot 侧的联系人列表会随之更新。`}
                confirmText="删除"
                destructive
                activity={{ title: '删除好友', errorTitle: '删除失败' }}
                onConfirm={async () => {
                    await api.mock.removeFriend(peer.uin);
                }}
            />
        </div>
    );
}
