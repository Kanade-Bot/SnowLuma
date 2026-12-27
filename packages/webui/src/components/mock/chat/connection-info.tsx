import { useState } from 'react';
import { Check, Copy, Plug } from 'lucide-react';
import { Modal } from '@/components/interior/modal';
import { Button } from '@/components/ui/button';
import { useApi } from '@/lib/api';
import type { HttpServerNetwork, OneBotConfig, WsServerNetwork } from '@/types';
import { cn, copyText } from '@/lib/utils';

function serverUrl(scheme: 'http' | 'ws', server: HttpServerNetwork | WsServerNetwork): string {
    return `${scheme}://${server.host || '127.0.0.1'}:${server.port}${server.path || ''}`;
}

interface ConnectionRowProps {
    label: string;
    value: string;
    secret?: boolean;
    copied: boolean;
    onCopy: () => void;
}

function ConnectionRow({ label, value, secret, copied, onCopy }: ConnectionRowProps) {
    return (
        <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{label}</span>
            <div className="flex items-center gap-2">
                <code
                    className={cn(
                        'min-w-0 flex-1 break-all rounded-md border border-border/60 bg-muted/40 px-2 py-1.5 font-mono text-xs',
                        secret && 'select-none blur-[3px] focus:blur-none',
                    )}
                    tabIndex={secret ? 0 : undefined}
                    title={secret ? '选中后可见；点击复制获取明文' : undefined}
                >
                    {value || '（未设置）'}
                </code>
                <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    className="shrink-0"
                    aria-label={`复制${label}`}
                    title={`复制${label}`}
                    disabled={!value}
                    onClick={onCopy}
                >
                    {copied ? (
                        <Check className="size-4 text-success" />
                    ) : (
                        <Copy className="size-4" />
                    )}
                </Button>
            </div>
        </div>
    );
}

/** "bot 如何连接" — the OneBot endpoints and tokens of the mock bot, with copy buttons. */
export function ConnectionInfoButton({
    botUin,
    mediaBase,
}: {
    botUin: number;
    mediaBase: string | undefined;
}) {
    const api = useApi();
    const [open, setOpen] = useState(false);
    const [config, setConfig] = useState<OneBotConfig | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [copied, setCopied] = useState<string | null>(null);

    const load = async () => {
        setLoading(true);
        setError(null);

        try {
            setConfig(await api.config.get(String(botUin)));
        } catch (caught) {
            setConfig(null);
            setError(caught instanceof Error ? caught.message : String(caught));
        } finally {
            setLoading(false);
        }
    };

    const openModal = () => {
        setOpen(true);
        void load();
    };

    const copy = async (key: string, value: string) => {
        if (await copyText(value)) {
            setCopied(key);
            setTimeout(() => setCopied((current) => (current === key ? null : current)), 1200);
        }
    };

    const rows: ConnectionRowProps[] = [];

    for (const [index, server] of (config?.networks.httpServers ?? []).entries()) {
        rows.push({
            label: `HTTP 服务${index + 1}${server.enabled === false ? '（已停用）' : ''}`,
            value: serverUrl('http', server),
            copied: copied === `http-${index}`,
            onCopy: () => void copy(`http-${index}`, serverUrl('http', server)),
        });

        if (server.accessToken) {
            rows.push({
                label: `HTTP 访问令牌 ${index + 1}`,
                value: server.accessToken,
                secret: true,
                copied: copied === `http-token-${index}`,
                onCopy: () => void copy(`http-token-${index}`, server.accessToken ?? ''),
            });
        }
    }

    for (const [index, server] of (config?.networks.wsServers ?? []).entries()) {
        const url = serverUrl('ws', server);
        rows.push({
            label: `WebSocket 服务${index + 1}${server.enabled === false ? '（已停用）' : ''}${server.role ? ` · ${server.role}` : ''}`,
            value: url,
            copied: copied === `ws-${index}`,
            onCopy: () => void copy(`ws-${index}`, url),
        });

        if (server.accessToken) {
            rows.push({
                label: `WebSocket 访问令牌 ${index + 1}`,
                value: server.accessToken,
                secret: true,
                copied: copied === `ws-token-${index}`,
                onCopy: () => void copy(`ws-token-${index}`, server.accessToken ?? ''),
            });
        }
    }

    return (
        <>
            <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="bot 连接信息"
                title="bot 连接信息"
                onClick={openModal}
            >
                <Plug className="size-4" aria-hidden="true" />
            </Button>
            <Modal
                open={open}
                onClose={() => setOpen(false)}
                title="bot 连接信息"
                description="把地址与令牌填进 bot 的 OneBot 配置；令牌只显示给当前登录的 WebUI 会话。"
                maxWidth={560}
            >
                <div className="flex flex-col gap-3">
                    <ConnectionRow
                        label="QQ 号"
                        value={String(botUin)}
                        copied={copied === 'uin'}
                        onCopy={() => void copy('uin', String(botUin))}
                    />
                    {loading && <p className="text-xs text-muted-foreground">正在读取配置…</p>}
                    {error && (
                        <p
                            role="alert"
                            className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
                        >
                            读取配置失败：{error}
                        </p>
                    )}
                    {config && rows.length === 0 && (
                        <p className="text-sm text-muted-foreground">
                            配置里没有 HTTP 或 WebSocket 服务。
                        </p>
                    )}
                    {rows.map((row) => (
                        <ConnectionRow key={row.label} {...row} />
                    ))}
                    <ConnectionRow
                        label="媒体基地址（bot 下载图片等媒体时使用）"
                        value={mediaBase ?? ''}
                        copied={copied === 'media'}
                        onCopy={() => void copy('media', mediaBase ?? '')}
                    />
                </div>
            </Modal>
        </>
    );
}
