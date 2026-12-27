import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError, useApi } from '@/lib/api';

/** `unknown` lasts only until `/api/mock/status` has answered once. */
export type RuntimeMode = 'unknown' | 'real' | 'mock';

export interface RuntimeModeValue {
    mode: RuntimeMode;
    /** Set when the mode could not be determined; the UI then behaves as real mode. */
    error: string | null;
}

const RuntimeModeContext = createContext<RuntimeModeValue>({ mode: 'unknown', error: null });

/**
 * Asks the backend once whether the QQ-less mock runtime is serving. The
 * route only exists in mock mode, so a 404 is the real-mode answer rather
 * than an error.
 */
export function RuntimeModeProvider({ children }: { children: ReactNode }) {
    const api = useApi();
    const [value, setValue] = useState<RuntimeModeValue>({ mode: 'unknown', error: null });

    useEffect(() => {
        let active = true;

        api.mock.status().then(
            () => {
                if (active) {
                    setValue({ mode: 'mock', error: null });
                }
            },
            (error: unknown) => {
                if (!active) {
                    return;
                }

                const notMock = error instanceof ApiError && error.status === 404;
                setValue({
                    mode: 'real',
                    error: notMock ? null : error instanceof Error ? error.message : String(error),
                });
            },
        );

        return () => {
            active = false;
        };
    }, [api]);

    return <RuntimeModeContext.Provider value={value}>{children}</RuntimeModeContext.Provider>;
}

export function useRuntimeMode(): RuntimeModeValue {
    return useContext(RuntimeModeContext);
}

/** Nav gating: an item without `modes` is always shown; `unknown` is treated as real. */
export function modeAllows(mode: RuntimeMode, modes: readonly RuntimeMode[] | undefined): boolean {
    if (!modes || modes.length === 0) {
        return true;
    }

    return modes.includes(mode === 'unknown' ? 'real' : mode);
}
