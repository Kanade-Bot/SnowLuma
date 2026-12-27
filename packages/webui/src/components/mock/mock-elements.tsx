import type { ReactNode } from 'react';
import { FileText, ImageOff, LinkHorizontalOff, EighthNotes } from 'lucide-react';
import { Markdown } from '@/lib/markdown';
import { elementMediaReference, type MessageElement } from '@/lib/api/mock-element';
import { mockMediaSrc } from '@/lib/api/mock-types';
import { cn, formatBytes } from '@/lib/utils';

export interface MockElementViewProps {
    elements: readonly MessageElement[];
    /** Element positions whose media file is missing on the server. */
    missingMedia?: readonly number[];
    /** Renders the quoted message for a `reply` element. */
    renderQuote?: (element: MessageElement) => ReactNode;
    /**
     * Display name for an `at` target that carries no text: OneBot segments
     * only carry the uin, and `@20001` tells the tester less than `@夜雨声烦`.
     */
    resolveName?: (uin: number) => string | undefined;
}

const QQ_FACE_URL = 'https://qzonestyle.gtimg.cn/qzone/em/e{id}.png';

function string_(element: MessageElement, field: string): string {
    const value = element[field];
    return typeof value === 'string' ? value : '';
}

function number_(element: MessageElement, field: string): number | undefined {
    const value = element[field];
    return typeof value === 'number' ? value : undefined;
}

/**
 * Renders protocol elements the way a chat client would. Everything it
 * cannot draw is labelled as unsupported rather than dropped, so the tester
 * always sees what the bot was sent.
 */
export function MockElementView({
    elements,
    missingMedia,
    renderQuote,
    resolveName,
}: MockElementViewProps) {
    const missing = new Set(missingMedia ?? []);

    return (
        <>
            {elements.map((element, index) => (
                <MockElement
                    key={`${element.type}-${index}`}
                    element={element}
                    missing={missing.has(index)}
                    renderQuote={renderQuote}
                    resolveName={resolveName}
                />
            ))}
        </>
    );
}

function MockElement({
    element,
    missing,
    renderQuote,
    resolveName,
}: {
    element: MessageElement;
    missing: boolean;
    renderQuote?: MockElementViewProps['renderQuote'];
    resolveName?: MockElementViewProps['resolveName'];
}) {
    switch (element.type) {
        case 'text': {
            const text = string_(element, 'text');
            return text ? (
                <span className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                    {text}
                </span>
            ) : null;
        }

        case 'at': {
            const target = number_(element, 'targetUin');
            const fallback =
                target === 0
                    ? '全体成员'
                    : (resolveName?.(target ?? -1) ?? (target === undefined ? '' : String(target)));

            return (
                <span className="rounded bg-primary/15 px-1 py-0.5 text-primary">
                    {string_(element, 'text').trim() || `@${fallback}`}
                </span>
            );
        }

        case 'reply':
            return renderQuote ? (
                renderQuote(element)
            ) : (
                <Unsupported label="回复" element={element} />
            );

        case 'face': {
            const id = number_(element, 'faceId') ?? 0;
            return (
                <img
                    src={QQ_FACE_URL.replace('{id}', String(id))}
                    alt={`[表情 ${id}]`}
                    title={`face ${id}`}
                    className="inline-block size-6 align-middle"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                />
            );
        }

        case 'image': {
            const src = mockMediaSrc(elementMediaReference(element));

            if (!src) {
                return <Unsupported label="图片（无地址）" element={element} />;
            }

            return (
                <a href={src} target="_blank" rel="noreferrer" className="block max-w-xs">
                    {missing ? (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-border/60 px-2 py-3 text-xs text-muted-foreground">
                            <ImageOff className="size-4" />
                            图片文件已丢失
                        </span>
                    ) : (
                        <img
                            src={src}
                            alt={string_(element, 'summary') || '图片'}
                            loading="lazy"
                            className={cn(
                                'max-h-72 rounded-lg border border-border/40 object-contain',
                                element.flash === true && 'max-h-40 opacity-90',
                            )}
                        />
                    )}
                    {element.flash === true && (
                        <span className="text-micro text-muted-foreground">闪照</span>
                    )}
                </a>
            );
        }

        case 'record': {
            const src = mockMediaSrc(elementMediaReference(element));
            return (
                <MediaChip
                    icon={<EighthNotes className="size-4" />}
                    title={string_(element, 'fileName') || '语音'}
                    subtitle="QQ 语音通常为 silk 编码，浏览器无法播放"
                    href={src}
                    missing={missing}
                />
            );
        }

        case 'video': {
            const src = mockMediaSrc(elementMediaReference(element));

            if (!src) {
                return <Unsupported label="视频（无地址）" element={element} />;
            }

            return missing ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <LinkHorizontalOff className="size-4" />
                    视频文件已丢失
                </span>
            ) : (
                <video
                    src={src}
                    controls
                    preload="metadata"
                    className="max-h-64 max-w-xs rounded-lg border border-border/40"
                />
            );
        }

        case 'file':
            return (
                <MediaChip
                    icon={<FileText className="size-4" />}
                    title={string_(element, 'fileName') || '文件'}
                    subtitle={
                        number_(element, 'fileSize')
                            ? formatBytes(number_(element, 'fileSize')!)
                            : undefined
                    }
                    href={mockMediaSrc(elementMediaReference(element))}
                    missing={missing}
                    download
                />
            );
        case 'markdown':
            return <Markdown content={string_(element, 'text')} />;
        case 'mface':
            return (
                <span className="rounded-full border border-border/60 px-2 py-0.5 text-xs">
                    {string_(element, 'text') || '商城表情'}
                </span>
            );
        default:
            return <Unsupported label={element.type} element={element} />;
    }
}

function MediaChip({
    icon,
    title,
    subtitle,
    href,
    missing,
    download,
}: {
    icon: ReactNode;
    title: string;
    subtitle?: string;
    href?: string;
    missing: boolean;
    download?: boolean;
}) {
    const body = (
        <>
            {icon}
            <span className="min-w-0">
                <span className="block truncate text-sm">{title}</span>
                {subtitle && (
                    <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
                )}
            </span>
        </>
    );

    return (
        <span className="inline-flex max-w-xs items-center gap-2 rounded-lg border border-border/60 bg-background/60 px-2.5 py-1.5 align-middle">
            {missing ? (
                <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    {body}
                    （文件已丢失）
                </span>
            ) : href ? (
                <a
                    href={href}
                    target={download ? undefined : '_blank'}
                    rel="noreferrer"
                    download={download ? title : undefined}
                    className="inline-flex min-w-0 items-center gap-2 hover:underline"
                >
                    {body}
                </a>
            ) : (
                body
            )}
        </span>
    );
}

/** An element the view cannot draw: labelled, never silently dropped. */
function Unsupported({ label, element }: { label: string; element: MessageElement }) {
    return (
        <span
            className="inline-flex items-center gap-1 rounded border border-dashed border-warning/60 px-1.5 py-0.5 text-xs text-warning-foreground"
            title={`元素类型：${element.type}`}
        >
            未支持元素：{label || element.type}
        </span>
    );
}
