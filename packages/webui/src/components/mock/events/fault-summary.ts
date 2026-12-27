import {
    formatMockDateTime,
    type MockFaultEffect,
    type MockFaultRule,
    type MockFaultScope,
} from '@/lib/api/mock-types';

/** One line per effect kind, e.g. `错误：…`, `延迟：2000 ms`, `概率 0.3 错误：…`. */
export function describeFaultEffect(effect: MockFaultEffect): string {
    switch (effect.type) {
        case 'error':
            return `错误：${effect.message}`;
        case 'delay':
            return `延迟：${effect.ms} ms`;
        case 'probability':
            return `概率 ${effect.probability} 错误：${effect.effect.message}`;
    }
}

export function describeFaultScope(scope: MockFaultScope | undefined): string {
    if (!scope) {
        return '全部会话';
    }

    switch (scope.kind) {
        case 'group':
            return `群 ${scope.groupId ?? '?'}`;
        case 'private':
            return `私聊 ${scope.peerUin ?? '?'}`;
        case 'temp':
            return `临时会话 ${scope.peerUin ?? '?'}${scope.groupId === undefined ? '' : `（群 ${scope.groupId}）`}`;
    }
}

/** Absent means unlimited; zero left never fires again. */
export function describeFaultRemaining(rule: Pick<MockFaultRule, 'remaining'>): string {
    if (rule.remaining === undefined) {
        return '不限';
    }

    return rule.remaining === 0 ? '剩余 0 次（不再触发）' : `剩余 ${rule.remaining} 次`;
}

/** `lastFiredAt` is a Unix-second timestamp like every other mock time. */
export function formatFaultFiredAt(lastFiredAt: number | undefined): string {
    return lastFiredAt === undefined ? '—' : formatMockDateTime(lastFiredAt);
}
