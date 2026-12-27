import { CircleExclamationPoint, Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useFlashMessage, type FlashMessage } from '@/hooks/use-flash-message';
import { cn, copyText } from '@/lib/utils';

/** A failure that stays next to the control that caused it. */
export function InlineError({ error, className }: { error: string | null; className?: string }) {
    if (!error) {
        return null;
    }

    return (
        <p
            role="alert"
            className={cn('flex items-start gap-1.5 text-xs text-destructive', className)}
        >
            <CircleExclamationPoint className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0 break-words">{error}</span>
        </p>
    );
}

export function FlashText({ msg }: { msg: FlashMessage | null }) {
    if (!msg) {
        return null;
    }

    return (
        <span
            role="status"
            className={cn('text-xs', msg.kind === 'ok' ? 'text-success' : 'text-destructive')}
        >
            {msg.text}
        </span>
    );
}

/** A labelled block for one form control. The control carries its own `aria-label`. */
export function Field({
    label,
    hint,
    error,
    children,
    className,
}: {
    label: string;
    hint?: ReactNode;
    error?: string;
    children: ReactNode;
    className?: string;
}) {
    return (
        <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
            <span className="text-xs font-medium text-muted-foreground">{label}</span>
            {children}
            {error ? (
                <InlineError error={error} />
            ) : hint ? (
                <span className="text-[11px] leading-relaxed text-muted-foreground">{hint}</span>
            ) : null}
        </div>
    );
}

/** A handle the bot will see, with a copy button. */
export function FlagChip({ label, value, hint }: { label: string; value: string; hint?: string }) {
    const { msg, flash } = useFlashMessage();

    const copy = async () => {
        const copied = await copyText(value);
        flash(copied ? 'ok' : 'err', copied ? '已复制' : '复制失败，请手动选择文本');
    };

    return (
        <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">{label}</span>
            <div className="flex min-w-0 items-center gap-1.5">
                <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 font-mono text-xs">
                    {value}
                </code>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`复制${label}`}
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                    onClick={() => void copy()}
                >
                    <Copy className="size-4" />
                </Button>
            </div>
            {msg ? (
                <FlashText msg={msg} />
            ) : hint ? (
                <span className="text-[11px] text-muted-foreground">{hint}</span>
            ) : null}
        </div>
    );
}
