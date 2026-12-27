import { createLogger } from '@snowluma/common/logger';
import { MockFaultError, MockValidationError } from './errors';

const log = createLogger('Mock.Faults');

export type MockFaultEffect =
    | { type: 'error'; message: string }
    | { type: 'delay'; ms: number }
    | { type: 'probability'; probability: number; effect: { type: 'error'; message: string } };

export interface MockFaultScope {
    kind: 'group' | 'private' | 'temp';
    groupId?: number;
    peerUin?: number;
}

export interface MockFaultRule {
    id: string;
    name: string;
    enabled: boolean;
    /** `*`, an area (`message.*`), or a prefix of one method (`message.send*`). */
    method: string;
    /** Only calls on this conversation match. Absent matches every conversation. */
    scope?: MockFaultScope;
    effect: MockFaultEffect;
    /** Matches left. Absent means unlimited; a rule with 0 left never fires. */
    remaining?: number;
    /** Times the rule actually fired. */
    hits: number;
    /** When the rule last fired, Unix seconds like every other mock timestamp. */
    lastFiredAt?: number;
}

export interface MockFaultTarget {
    /** `area.method`, exactly as the Proxy names it. */
    method: string;
    conversation?: MockFaultScope;
}

export type MockFaultEvent =
    | { kind: 'changed'; rules: MockFaultRule[] }
    | { kind: 'fired'; rules: MockFaultRule[]; ruleId: string };

const MAX_DELAY_MS = 60_000;
const RULE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const METHOD_PATTERN = /^(\*|[a-zA-Z]+)(\.[A-Za-z0-9_*]*)?$/;

function preset(
    id: string,
    name: string,
    effect: MockFaultEffect,
    remaining?: number,
): MockFaultRule {
    return {
        id,
        name,
        enabled: false,
        method: 'message.send*',
        effect,
        ...(remaining !== undefined ? { remaining } : {}),
        hits: 0,
    };
}

export const FAULT_PRESETS: readonly MockFaultRule[] = [
    preset(
        'send-fail-once',
        '下一次发送失败',
        {
            type: 'error',
            message: '发送失败（mock 注入）',
        },
        1,
    ),
    preset('send-delay-2s', '所有发送延迟 2 秒', { type: 'delay', ms: 2000 }),
    preset('send-fail-30', '30% 概率发送失败', {
        type: 'probability',
        probability: 0.3,
        effect: { type: 'error', message: '发送失败（mock 注入的随机故障）' },
    }),
];

function asUin(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
        ? value
        : undefined;
}

/** The conversation a method acts on, derived from its positional arguments. */
export function conversationOfCall(
    method: string,
    args: readonly unknown[],
): MockFaultScope | undefined {
    if (method.startsWith('groupAdmin.')) {
        return { kind: 'group', groupId: asUin(args[0]) };
    }

    switch (method) {
        case 'message.sendGroup':
        case 'message.recallGroup':
        case 'message.markGroupRead':
            return { kind: 'group', groupId: asUin(args[0]) };
        case 'message.sendPrivate':
        case 'message.recallPrivate':
        case 'message.markPrivateRead':
            return { kind: 'private', peerUin: asUin(args[0]) };
        case 'message.sendGroupTempMessage':
            return { kind: 'temp', peerUin: asUin(args[0]), groupId: asUin(args[1]) };
        case 'interaction.sendPoke':
            return args[0] === true
                ? { kind: 'group', groupId: asUin(args[1]) }
                : { kind: 'private', peerUin: asUin(args[1]) };
        default:
            return undefined;
    }
}

/** `*`, `message`, `message.*`, `message.send*` or an exact `area.method`. */
export function methodMatches(pattern: string, method: string): boolean {
    if (pattern === '*') {
        return true;
    }

    const [area, name] = splitMethod(method);
    const [patternArea, patternName] = splitMethod(pattern);

    if (patternArea !== area) {
        return false;
    }

    if (patternName === undefined || patternName === '*') {
        return true;
    }

    if (patternName.endsWith('*')) {
        return name !== undefined && name.startsWith(patternName.slice(0, -1));
    }

    return patternName === name;
}

function splitMethod(value: string): [string, string | undefined] {
    const dot = value.indexOf('.');
    return dot < 0 ? [value, undefined] : [value.slice(0, dot), value.slice(dot + 1)];
}

function scopeMatches(rule: MockFaultScope | undefined, call: MockFaultScope | undefined): boolean {
    if (!rule) {
        return true;
    }

    if (!call || rule.kind !== call.kind) {
        return false;
    }

    if (rule.groupId !== undefined && rule.groupId !== call.groupId) {
        return false;
    }

    return rule.peerUin === undefined || rule.peerUin === call.peerUin;
}

function snapshot(rule: MockFaultRule): MockFaultRule {
    return { ...rule, effect: structuredClone(rule.effect) };
}

/**
 * Fault rules injected below OneBot, at the Api seam, so a bot observes the
 * same error path a real protocol failure takes. Rules live in memory only:
 * they describe this test session, not the world.
 */
export class MockFaultEngine {
    private rules = new Map<string, MockFaultRule>();
    private readonly listeners = new Set<(event: MockFaultEvent) => void>();

    constructor() {
        this.reset();
    }

    /** Back to the three disabled presets. */
    reset(): void {
        this.rules = new Map(FAULT_PRESETS.map((rule) => [rule.id, structuredClone(rule)]));
        this.emit({ kind: 'changed', rules: this.list() });
    }

    list(): MockFaultRule[] {
        return [...this.rules.values()].map(snapshot);
    }

    get(id: string): MockFaultRule | undefined {
        const rule = this.rules.get(id);
        return rule ? snapshot(rule) : undefined;
    }

    subscribe(listener: (event: MockFaultEvent) => void): () => void {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    }

    /**
     * Validates and stores one rule, preset or custom. Re-saving an existing id
     * edits that rule: its statistics belong to the session, not to the
     * definition, so toggling or renaming a rule keeps them.
     */
    upsert(input: unknown): MockFaultRule {
        const parsed = parseRule(input);
        const existing = this.rules.get(parsed.id);
        const rule: MockFaultRule =
            existing === undefined
                ? parsed
                : {
                      ...parsed,
                      hits: existing.hits,
                      ...(existing.lastFiredAt === undefined
                          ? {}
                          : { lastFiredAt: existing.lastFiredAt }),
                  };

        this.rules.set(rule.id, rule);
        log.info('fault rule saved id=%s method=%s enabled=%s', rule.id, rule.method, rule.enabled);
        this.emit({ kind: 'changed', rules: this.list() });
        return snapshot(rule);
    }

    remove(id: string): boolean {
        if (!this.rules.delete(id)) {
            return false;
        }

        this.emit({ kind: 'changed', rules: this.list() });
        return true;
    }

    /** Arms a one-shot rule so its very next matching call fails. */
    trigger(id: string): MockFaultRule {
        const rule = this.rules.get(id);

        if (!rule) {
            throw new MockValidationError(`mock 故障规则 ${id} 不存在`);
        }

        rule.enabled = true;
        rule.remaining = 1;
        this.emit({ kind: 'changed', rules: this.list() });
        return snapshot(rule);
    }

    /** True when any rule could fire for this call. Lets synchronous Api methods stay synchronous. */
    hasMatch(target: MockFaultTarget): boolean {
        for (const rule of this.rules.values()) {
            if (this.matches(rule, target)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Runs before every Api call. Resolves once every matched delay has
     * elapsed; rejects with {@link MockFaultError} when a rule fails the call.
     */
    async apply(target: MockFaultTarget): Promise<void> {
        let delayMs = 0;

        for (const rule of this.rules.values()) {
            if (!this.matches(rule, target)) {
                continue;
            }

            if (rule.effect.type === 'delay') {
                delayMs = Math.max(delayMs, rule.effect.ms);
                this.consume(rule);
                continue;
            }

            const probability = rule.effect.type === 'probability' ? rule.effect.probability : 1;
            const message =
                rule.effect.type === 'probability'
                    ? rule.effect.effect.message
                    : rule.effect.message;

            // A roll that does not select the rule leaves it armed for the next call.
            if (Math.random() >= probability) {
                continue;
            }

            this.consume(rule);

            if (delayMs > 0) {
                await sleep(delayMs);
            }

            throw new MockFaultError(rule.id, message);
        }

        if (delayMs > 0) {
            await sleep(delayMs);
        }
    }

    private matches(rule: MockFaultRule, target: MockFaultTarget): boolean {
        return (
            rule.enabled &&
            rule.remaining !== 0 &&
            methodMatches(rule.method, target.method) &&
            scopeMatches(rule.scope, target.conversation)
        );
    }

    private consume(rule: MockFaultRule): void {
        if (rule.remaining !== undefined) {
            rule.remaining = Math.max(0, rule.remaining - 1);
        }

        rule.hits += 1;
        rule.lastFiredAt = Math.floor(Date.now() / 1000);
        log.warn(
            'fault injected id=%s method=%s remaining=%s',
            rule.id,
            rule.method,
            rule.remaining === undefined ? 'unlimited' : String(rule.remaining),
        );
        this.emit({ kind: 'fired', rules: this.list(), ruleId: rule.id });
    }

    private emit(event: MockFaultEvent): void {
        for (const listener of [...this.listeners]) {
            listener(event);
        }
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

function parseRule(input: unknown): MockFaultRule {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new MockValidationError('故障规则必须是对象');
    }

    const raw = input as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';

    if (!RULE_ID.test(id)) {
        throw new MockValidationError('故障规则 id 只能包含字母、数字、-、_，且不超过 64 个字符');
    }

    const method = typeof raw.method === 'string' ? raw.method.trim() : '';

    if (!METHOD_PATTERN.test(method)) {
        throw new MockValidationError(
            '故障规则 method 格式无效，示例：message.sendGroup、message.send*、*',
        );
    }

    return {
        id,
        name: text(raw.name, 64) ?? id,
        enabled: raw.enabled === true,
        method,
        ...(parseScope(raw.scope) !== undefined ? { scope: parseScope(raw.scope) } : {}),
        effect: parseEffect(raw.effect),
        ...(isCount(raw.remaining) ? { remaining: raw.remaining as number } : {}),
        hits: 0,
    };
}

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function text(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }

    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : undefined;
}

function parseScope(value: unknown): MockFaultScope | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }

    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new MockValidationError('故障规则 scope 必须是对象');
    }

    const raw = value as Record<string, unknown>;

    if (raw.kind !== 'group' && raw.kind !== 'private' && raw.kind !== 'temp') {
        throw new MockValidationError('故障规则 scope.kind 必须是 group / private / temp');
    }

    const id = (field: string): number | undefined => {
        const entry = raw[field];

        if (entry === undefined || entry === null) {
            return undefined;
        }

        if (!isCount(entry) || entry === 0) {
            throw new MockValidationError(`故障规则 scope.${field} 必须是正整数`);
        }

        return entry;
    };

    return { kind: raw.kind, groupId: id('groupId'), peerUin: id('peerUin') };
}

function parseEffect(value: unknown): MockFaultEffect {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new MockValidationError('故障效果必须是对象');
    }

    const raw = value as Record<string, unknown>;

    if (raw.type === 'delay') {
        const ms = raw.ms;

        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > MAX_DELAY_MS) {
            throw new MockValidationError(`故障效果 delay.ms 必须是 0～${MAX_DELAY_MS} 的数字`);
        }

        return { type: 'delay', ms };
    }

    if (raw.type === 'probability') {
        const probability = raw.probability;
        const inner = raw.effect;
        const message =
            typeof inner === 'object' && inner !== null && !Array.isArray(inner)
                ? text((inner as Record<string, unknown>).message, 256)
                : undefined;

        if (typeof probability !== 'number' || !(probability > 0) || probability > 1) {
            throw new MockValidationError('故障效果 probability 必须是 (0, 1] 的数字');
        }

        if (!message) {
            throw new MockValidationError('故障效果需要 effect.message');
        }

        return { type: 'probability', probability, effect: { type: 'error', message } };
    }

    const message = text(raw.message, 256);

    if (!message) {
        throw new MockValidationError('故障效果需要非空的 message');
    }

    if (raw.type === 'error') {
        return { type: 'error', message };
    }

    throw new MockValidationError('故障效果 type 必须是 error / delay / probability');
}
