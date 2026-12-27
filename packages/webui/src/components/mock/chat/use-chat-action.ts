import { useCallback } from 'react';
import {
    actionErrorMessage,
    useActionFeedback,
    type ActionFeedbackOptions,
} from '@/contexts/ActionFeedbackContext';

export type ChatActionResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * `runAction` for controls that also need the failure inline: the bottom-right
 * notice still appears, and the caller gets the message to keep under its own
 * button instead of letting the rejection escape as an unhandled error.
 */
export function useChatAction() {
    const { runAction } = useActionFeedback();

    return useCallback(
        async <T>(
            options: ActionFeedbackOptions<T>,
            action: () => Promise<T>,
        ): Promise<ChatActionResult<T>> => {
            try {
                const value = await runAction(options, action);

                return { ok: true, value };
            } catch (error) {
                console.error(`[mock-chat] ${options.title} failed`, error);

                return { ok: false, error: actionErrorMessage(error) };
            }
        },
        [runAction],
    );
}
