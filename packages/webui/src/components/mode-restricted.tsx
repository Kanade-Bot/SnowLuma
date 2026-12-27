import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { modeAllows, useRuntimeMode } from '@/contexts/RuntimeModeContext';

/**
 * Keeps a page out of runtime modes it does not belong to (the process
 * injector needs a real QQ; the mock pages need `SNOWLUMA_MOCK=1`). Shows an
 * explicit notice instead of an empty or failing page.
 */
export function ModeRestricted({
    modes,
    title,
    description,
    children,
}: {
    modes: readonly ('real' | 'mock')[];
    title: string;
    description: string;
    children: ReactNode;
}) {
    const { mode } = useRuntimeMode();

    if (modeAllows(mode, modes)) {
        return <>{children}</>;
    }

    return (
        <div
            role="status"
            className="mx-auto flex w-full max-w-xl flex-col gap-3 rounded-2xl border border-border/60 bg-card/80 px-6 py-8 text-center"
        >
            <h2 className="text-base font-semibold">{title}</h2>
            <p className="text-sm text-muted-foreground">{description}</p>
            <Link
                to="/"
                className="mx-auto rounded-lg bg-primary/15 px-3 py-1.5 text-sm text-primary hover:bg-primary/20"
            >
                返回总览
            </Link>
        </div>
    );
}
