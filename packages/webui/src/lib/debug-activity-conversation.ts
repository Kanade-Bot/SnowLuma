import type { DebugStreamMessage } from '@/types';

type ActivityRow = Extract<DebugStreamMessage, { kind: 'event' | 'action' }>;

/** Actions whose success means "a message now exists in a conversation". */
export const SEND_ACTIONS: ReadonlySet<string> = new Set([
    'send_group_msg',
    'send_private_msg',
    'send_msg',
    'send_group_forward_msg',
    'send_private_forward_msg',
    'upload_group_file',
    'upload_private_file',
]);

function number_(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
        ? value
        : undefined;
}

function positiveString(value: unknown): number | undefined {
    if (typeof value === 'string' && /^\d+$/.test(value)) {
        return number_(Number(value));
    }

    return undefined;
}

/**
 * The mock conversation key (`g_<group>`, `u_<peer>`, `t_<peer>_<group>`) an
 * activity row belongs to, or undefined for rows outside any conversation
 * (status events, profile actions, unknown ids).
 */
export function conversationKeyOf(msg: ActivityRow): string | undefined {
    if (msg.kind === 'event') {
        const event = msg.event;

        if (event.post_type === 'message' || event.post_type === 'message_sent') {
            const groupId = number_(event.group_id);
            const peer =
                event.message_type === 'private'
                    ? (number_(event.target_id) ?? number_(event.user_id))
                    : undefined;

            if (event.message_type === 'private') {
                return peer === undefined ? undefined : `u_${peer}`;
            }

            return groupId === undefined ? undefined : `g_${groupId}`;
        }

        const groupId = number_(event.group_id);
        return groupId !== undefined ? `g_${groupId}` : undefined;
    }

    const params = (msg.params ?? {}) as Record<string, unknown>;
    const groupId = number_(params.group_id) ?? positiveString(params.group_id);
    const userId = number_(params.user_id) ?? positiveString(params.user_id);

    if (groupId !== undefined && userId !== undefined && params.message_type === 'private') {
        return `t_${userId}_${groupId}`;
    }

    if (groupId !== undefined) {
        return `g_${groupId}`;
    }

    return userId === undefined ? undefined : `u_${userId}`;
}

/**
 * The bot-visible `message_id` a successful send action produced, when the
 * response carries one — what the chat page highlights.
 */
export function chatHighlightOf(msg: ActivityRow): number | undefined {
    if (msg.kind !== 'action' || !SEND_ACTIONS.has(msg.action)) {
        return undefined;
    }

    const response = msg.response as
        { status?: string; data?: { message_id?: unknown } } | undefined;

    if (response?.status !== 'ok') {
        return undefined;
    }

    const messageId = response.data?.message_id;
    return typeof messageId === 'number' && Number.isSafeInteger(messageId) ? messageId : undefined;
}

/** Deep link into the mock chat for a row, when both the conversation and message are known. */
export function chatLinkOf(msg: ActivityRow): { conversation: string; highlight: number } | null {
    const conversation = conversationKeyOf(msg);
    const highlight = chatHighlightOf(msg);

    return conversation !== undefined && highlight !== undefined
        ? { conversation, highlight }
        : null;
}
