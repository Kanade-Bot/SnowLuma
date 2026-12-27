import { useCallback, useRef, useState } from 'react';
import {
    actionErrorMessage,
    useActionFeedback,
    type ActionFeedbackOptions,
} from '@/contexts/ActionFeedbackContext';
import { useApi } from '@/lib/api';

export type MockActionResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * `runAction` plus an error that stays in the calling section until the next
 * attempt, so a failure remains visible next to the control and not only in
 * the bottom-right notice.
 */
export function useMockAction() {
    const api = useApi();
    const { runAction } = useActionFeedback();
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const pending = useRef(0);

    const run = useCallback(
        async <T>(
            options: ActionFeedbackOptions<T>,
            action: () => Promise<T>,
        ): Promise<MockActionResult<T>> => {
            pending.current += 1;
            setBusy(true);
            setError(null);

            try {
                const value = await runAction(options, action);
                return { ok: true, value };
            } catch (caught) {
                const message = actionErrorMessage(caught);
                setError(message);
                return { ok: false, error: message };
            } finally {
                pending.current -= 1;

                if (pending.current === 0) {
                    setBusy(false);
                }
            }
        },
        [runAction],
    );

    const clearError = useCallback(() => setError(null), []);

    return { api, run, busy, error, clearError };
}
