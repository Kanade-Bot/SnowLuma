import type { MockFaultEffect, MockFaultRule } from '@/lib/api/mock-types';
import { conversationRefLabel, type MockConversationRef } from './conversation';

/** The three rules the backend seeds; the chat page shows them as quick toggles. */
export const PRESET_FAULT_IDS: readonly string[] = [
    'send-fail-once',
    'send-delay-2s',
    'send-fail-30',
];
export const DEFAULT_FAULT_METHOD = 'message.send*';
const MAX_DELAY_MS = 60_000;
const RULE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const METHOD_PATTERN = /^(\*|[a-zA-Z]+)(\.[A-Za-z0-9_*]*)?$/;

export function describeFaultEffect(effect: MockFaultEffect): string {
    switch (effect.type) {
        case 'error':
            return `抛出错误：${effect.message}`;
        case 'delay':
            return `延迟 ${effect.ms} 毫秒`;
        case 'probability':
            return `${Math.round(effect.probability * 100)}% 概率抛出：${effect.effect.message}`;
    }
}

export function describeFaultScope(rule: MockFaultRule): string {
    const scope = rule.scope;

    if (!scope) {
        return '所有会话';
    }

    const ref = faultScopeRef(scope);

    return `仅 ${ref ? conversationRefLabel(ref) : scope.kind === 'group' ? '群聊' : scope.kind === 'temp' ? '临时会话' : '私聊'}`;
}

/** The wire scope as a conversation reference, when it names one. */
export function faultScopeRef(
    scope: NonNullable<MockFaultRule['scope']>,
): MockConversationRef | null {
    if (scope.kind === 'group' && scope.groupId !== undefined) {
        return { kind: 'group', groupId: scope.groupId };
    }

    if (scope.kind === 'private' && scope.peerUin !== undefined) {
        return { kind: 'private', peerUin: scope.peerUin };
    }

    if (scope.kind === 'temp' && scope.peerUin !== undefined && scope.groupId !== undefined) {
        return { kind: 'temp', peerUin: scope.peerUin, groupId: scope.groupId };
    }

    return null;
}

/** Mirrors the backend's scope matching so the panel lists the rules that hit this conversation. */
export function faultAppliesTo(rule: MockFaultRule, ref: MockConversationRef | null): boolean {
    const scope = rule.scope;

    if (!scope) {
        return true;
    }

    if (!ref || scope.kind !== ref.kind) {
        return false;
    }

    if (
        scope.groupId !== undefined &&
        scope.groupId !== ('groupId' in ref ? ref.groupId : undefined)
    ) {
        return false;
    }

    return (
        scope.peerUin === undefined ||
        scope.peerUin === ('peerUin' in ref ? ref.peerUin : undefined)
    );
}

export function describeFaultRemaining(rule: MockFaultRule): string {
    return rule.remaining === undefined ? '不限次数' : `剩余 ${rule.remaining} 次`;
}

export type FaultEffectType = MockFaultEffect['type'];

/** Raw field values of the custom-rule form, validated together on submit. */
export interface CustomFaultInput {
    id: string;
    name: string;
    method: string;
    effectType: FaultEffectType;
    message: string;
    ms: string;
    probability: string;
    /** Empty means unlimited. */
    remaining: string;
}

export function suggestFaultId(taken: ReadonlySet<string>): string {
    let index = 1;

    while (taken.has(`custom-${index}`)) {
        index += 1;
    }

    return `custom-${index}`;
}

function fail(field: string, reason: string): never {
    throw new Error(`${field}${reason}`);
}

function parseCount(raw: string, field: string): number {
    const value = Number(raw);

    if (raw.trim() === '' || !Number.isSafeInteger(value) || value < 0) {
        fail(field, '必须是非负整数');
    }

    return value;
}

/** Builds the rule the form submits, scoped to one conversation; throws a Chinese reason when invalid. */
export function buildCustomFault(
    input: CustomFaultInput,
    ref: MockConversationRef | null,
): MockFaultRule {
    const id = input.id.trim();

    if (!RULE_ID.test(id)) {
        fail('规则 id', ' 只能包含字母、数字、-、_，且不超过 64 个字符');
    }

    const method = input.method.trim();

    if (!METHOD_PATTERN.test(method)) {
        fail('方法', ' 格式无效，示例：message.sendGroup、message.send*、*');
    }

    const effect = buildEffect(input);
    const scope: MockFaultRule['scope'] =
        ref?.kind === 'group'
            ? { kind: 'group', groupId: ref.groupId }
            : ref?.kind === 'temp'
              ? { kind: 'temp', peerUin: ref.peerUin, groupId: ref.groupId }
              : ref?.kind === 'private'
                ? { kind: 'private', peerUin: ref.peerUin }
                : undefined;
    const remaining =
        input.remaining.trim() === '' ? undefined : parseCount(input.remaining, '剩余次数');

    return {
        id,
        name: input.name.trim() || id,
        enabled: true,
        method,
        ...(scope ? { scope } : {}),
        effect,
        ...(remaining !== undefined ? { remaining } : {}),
        hits: 0,
    };
}

function buildEffect(input: CustomFaultInput): MockFaultEffect {
    const message = input.message.trim();

    if (input.effectType === 'delay') {
        const ms = Number(input.ms);

        if (input.ms.trim() === '' || !Number.isFinite(ms) || ms < 0 || ms > MAX_DELAY_MS) {
            fail('延迟', ` 必须是 0～${MAX_DELAY_MS} 的数字（毫秒）`);
        }

        return { type: 'delay', ms };
    }

    if (!message) {
        fail('错误信息', ' 不能为空');
    }

    if (input.effectType === 'probability') {
        const probability = Number(input.probability);

        if (
            input.probability.trim() === '' ||
            !Number.isFinite(probability) ||
            probability <= 0 ||
            probability > 1
        ) {
            fail('概率', ' 必须是 (0, 1] 之间的数字，例如 0.3');
        }

        return { type: 'probability', probability, effect: { type: 'error', message } };
    }

    return { type: 'error', message };
}
