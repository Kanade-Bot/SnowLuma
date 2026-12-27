import {
    GROUP_MESSAGE_EVENT,
    hashMessageIdInt32,
    PRIVATE_MESSAGE_EVENT,
    privateMessageEventName,
} from '@snowluma/onebot/message-id';
import type { MockMessage } from '../world/types';

/**
 * The OneBot `message_id` a bot sees for a stored message, computed with the
 * same hashing the OneBot pipeline applies. The chat page shows it so a
 * tester can quote it to a bot; the end-to-end test proves both agree.
 */
export function onebotMessageId(message: MockMessage): number {
    switch (message.scope) {
        case 'group':
            return hashMessageIdInt32(message.msgSeq, message.groupId ?? 0, GROUP_MESSAGE_EVENT);
        case 'private':
            // Incoming and outgoing private messages share the NT-sequence namespace.
            return hashMessageIdInt32(
                message.ntMsgSeq ?? 0,
                message.peerUin ?? 0,
                privateMessageEventName(true, (message.ntMsgSeq ?? 0) > 0),
            );
        case 'temp':
            return hashMessageIdInt32(message.msgSeq, message.peerUin ?? 0, PRIVATE_MESSAGE_EVENT);
    }
}
