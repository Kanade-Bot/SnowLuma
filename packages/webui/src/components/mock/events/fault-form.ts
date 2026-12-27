import type {
    MockConversationKind,
    MockFaultEffect,
    MockFaultRule,
    MockFaultScope,
} from '@/lib/api/mock-types';
import { isMockUin } from '@/components/mock/contacts/shared';

export type FaultEffectType = MockFaultEffect['type'];
export type FaultScopeKind = 'none' | MockConversationKind;

/** What `upsertFault` accepts: hit statistics are owned by the engine. */
export type FaultRuleInput = Partial<MockFaultRule> & { id: string };

export const MAX_FAULT_DELAY_MS = 60_000;
/** The backend's own limits, mirrored so the form can explain a refusal before it happens. */
export const FAULT_RULE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const FAULT_METHOD_PATTERN = /^(\*|[a-zA-Z]+)(\.[A-Za-z0-9_*]*)?$/;
export const FAULT_PRESET_IDS: ReadonlySet<string> = new Set([
    'send-fail-once',
    'send-delay-2s',
    'send-fail-30',
]);

export const FAULT_METHOD_PRESETS: readonly string[] = [
    'message.send*',
    'message.sendGroup',
    'message.sendPrivate',
    'message.*',
    'groupAdmin.*',
    '*',
];

export const EFFECT_TYPE_OPTIONS: ReadonlyArray<{ value: FaultEffectType; label: string }> = [
    { value: 'error', label: '抛出错误' },
    { value: 'delay', label: '延迟' },
    { value: 'probability', label: '按概率失败' },
];

export const SCOPE_KIND_OPTIONS: ReadonlyArray<{ value: FaultScopeKind; label: string }> = [
    { value: 'none', label: '全部会话' },
    { value: 'group', label: '仅某个群' },
    { value: 'private', label: '仅某个私聊' },
    { value: 'temp', label: '仅某个临时会话' },
];

export type FaultFormField =
    | 'form'
    | 'id'
    | 'name'
    | 'method'
    | 'scopeGroupId'
    | 'scopePeerUin'
    | 'message'
    | 'ms'
    | 'probability'
    | 'probabilityMessage'
    | 'remaining';

export type FaultFormErrors = Partial<Record<FaultFormField, string>>;

export interface FaultFormState {
    id: string;
    name: string;
    method: string;
    scopeKind: FaultScopeKind;
    scopeGroupId: string;
    scopePeerUin: string;
    effectType: FaultEffectType;
    /** The error text for `error`; kept while switching so a typo is not lost. */
    message: string;
    ms: string;
    probability: string;
    probabilityMessage: string;
    remaining: string;
    enabled: boolean;
}

/** Presets come back with "恢复预设"; a custom rule is gone once deleted. */
export function isPresetFault(id: string): boolean {
    return FAULT_PRESET_IDS.has(id);
}

/** The lowest `rule-N` id nobody uses yet. */
export function nextFaultRuleId(existingIds: readonly string[]): string {
    const taken = new Set(existingIds);
    let n = 1;

    while (taken.has(`rule-${n}`)) {
        n += 1;
    }

    return `rule-${n}`;
}

export function emptyFaultForm(existingIds: readonly string[]): FaultFormState {
    return {
        id: nextFaultRuleId(existingIds),
        name: '',
        method: 'message.send*',
        scopeKind: 'none',
        scopeGroupId: '',
        scopePeerUin: '',
        effectType: 'error',
        message: '',
        ms: '2000',
        probability: '0.3',
        probabilityMessage: '',
        remaining: '',
        enabled: true,
    };
}

export function faultFormFromRule(rule: MockFaultRule): FaultFormState {
    const scope = rule.scope;
    const effect = rule.effect;

    return {
        id: rule.id,
        name: rule.name,
        method: rule.method,
        scopeKind: scope?.kind ?? 'none',
        scopeGroupId: scope?.groupId === undefined ? '' : String(scope.groupId),
        scopePeerUin: scope?.peerUin === undefined ? '' : String(scope.peerUin),
        effectType: effect.type,
        message:
            effect.type === 'probability'
                ? effect.effect.message
                : effect.type === 'error'
                  ? effect.message
                  : '',
        ms: effect.type === 'delay' ? String(effect.ms) : '',
        probability: effect.type === 'probability' ? String(effect.probability) : '',
        probabilityMessage: effect.type === 'probability' ? effect.effect.message : '',
        remaining: rule.remaining === undefined ? '' : String(rule.remaining),
        enabled: rule.enabled,
    };
}

/**
 * Builds the rule payload and validates it the way the backend will, so a
 * mistake is reported next to its field instead of as a failed request.
 */
export function buildFaultRule(
    form: FaultFormState,
): { ok: true; value: FaultRuleInput } | { ok: false; errors: FaultFormErrors } {
    const errors: FaultFormErrors = {};
    const id = form.id.trim();
    const name = form.name.trim();
    const method = form.method.trim();

    if (!FAULT_RULE_ID_PATTERN.test(id)) {
        errors.id = 'id 只能包含字母、数字、-、_，且不超过 64 个字符';
    }

    if (name.length > 64) {
        errors.name = '名称不能超过 64 个字符';
    }

    if (!FAULT_METHOD_PATTERN.test(method)) {
        errors.method = '格式无效，示例：message.sendGroup、message.send*、message.*、*';
    }

    let scope: MockFaultScope | undefined;

    switch (form.scopeKind) {
        case 'none':
            break;
        case 'group':
            if (!isMockUin(form.scopeGroupId.trim())) {
                errors.scopeGroupId = '请选择或输入一个群号';
            } else {
                scope = { kind: 'group', groupId: Number(form.scopeGroupId.trim()) };
            }

            break;
        case 'private':
        case 'temp':
            if (!isMockUin(form.scopePeerUin.trim())) {
                errors.scopePeerUin = '请选择或输入对方的 QQ 号';
            } else {
                scope = { kind: form.scopeKind, peerUin: Number(form.scopePeerUin.trim()) };
            }

            break;
    }

    let effect: MockFaultEffect;

    switch (form.effectType) {
        case 'error': {
            const message = form.message.trim();

            if (!message) {
                errors.message = '请填写抛出的错误信息';
            } else if (message.length > 256) {
                errors.message = '错误信息不能超过 256 个字符';
            }

            effect = { type: 'error', message };
            break;
        }

        case 'delay': {
            const ms = Number(form.ms.trim());

            if (
                form.ms.trim() === '' ||
                !Number.isFinite(ms) ||
                ms < 0 ||
                ms > MAX_FAULT_DELAY_MS
            ) {
                errors.ms = `延迟必须是 0～${MAX_FAULT_DELAY_MS} 的毫秒数`;
            }

            effect = { type: 'delay', ms };
            break;
        }

        case 'probability': {
            const probability = Number(form.probability.trim());
            const message = form.probabilityMessage.trim();

            if (!(probability > 0) || probability > 1) {
                errors.probability = '概率必须是大于 0 且不超过 1 的数字，例如 0.3';
            }

            if (!message) {
                errors.probabilityMessage = '请填写失败时抛出的错误信息';
            } else if (message.length > 256) {
                errors.probabilityMessage = '错误信息不能超过 256 个字符';
            }

            effect = { type: 'probability', probability, effect: { type: 'error', message } };
            break;
        }
    }

    let remaining: number | undefined;
    const remainingText = form.remaining.trim();

    if (remainingText !== '') {
        const parsed = Number(remainingText);

        if (!Number.isSafeInteger(parsed) || parsed < 0) {
            errors.remaining = '剩余次数必须是非负整数，留空表示不限';
        } else {
            remaining = parsed;
        }
    }

    if (Object.values(errors).some(Boolean)) {
        return { ok: false, errors };
    }

    return {
        ok: true,
        value: {
            id,
            name,
            enabled: form.enabled,
            method,
            ...(scope ? { scope } : {}),
            effect,
            ...(remaining !== undefined ? { remaining } : {}),
        },
    };
}
