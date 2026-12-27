import type { MockConversationRef } from './types';

const KEY_PATTERN = /^(g|u|t)_(\d{5,10})(?:_(\d{5,10}))?$/;

export function groupKey(groupId: number): string {
    return `g_${groupId}`;
}

export function privateKey(peerUin: number): string {
    return `u_${peerUin}`;
}

export function tempKey(peerUin: number, groupId: number): string {
    return `t_${peerUin}_${groupId}`;
}

export function conversationKey(ref: MockConversationRef): string {
    switch (ref.kind) {
        case 'group':
            return groupKey(ref.groupId!);
        case 'temp':
            return tempKey(ref.peerUin!, ref.groupId!);
        case 'private':
            return privateKey(ref.peerUin!);
    }
}

/** Null for anything that is not a well-formed mock conversation key. */
export function parseConversationKey(key: string): MockConversationRef | null {
    const match = KEY_PATTERN.exec(key);

    if (!match) {
        return null;
    }

    const [, kind, peer, group] = match;

    switch (kind) {
        case 'g':
            return { kind: 'group', groupId: Number(peer) };
        case 'u':
            return group === undefined ? { kind: 'private', peerUin: Number(peer) } : null;
        case 't':
            return group === undefined
                ? null
                : { kind: 'temp', peerUin: Number(peer), groupId: Number(group) };
    }

    return null;
}

/** Human-readable title fragment, e.g. `群 30001` or `私聊 20001`. */
export function describeConversation(ref: MockConversationRef): string {
    switch (ref.kind) {
        case 'group':
            return `群 ${ref.groupId}`;
        case 'temp':
            return `${ref.peerUin} 的临时会话（群 ${ref.groupId}）`;
        case 'private':
            return `私聊 ${ref.peerUin}`;
    }
}
