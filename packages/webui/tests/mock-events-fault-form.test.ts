import { describe, expect, it } from 'vitest';
import {
    MAX_FAULT_DELAY_MS,
    buildFaultRule,
    emptyFaultForm,
    faultFormFromRule,
    isPresetFault,
    nextFaultRuleId,
    type FaultFormState,
} from '../src/components/mock/events/fault-form';
import {
    describeFaultEffect,
    describeFaultRemaining,
    describeFaultScope,
    formatFaultFiredAt,
} from '../src/components/mock/events/fault-summary';
import type { MockFaultRule } from '../src/lib/api/mock-types';

const base: FaultFormState = {
    ...emptyFaultForm([]),
    id: 'my-rule',
    name: '发送必败',
    message: '网络超时',
};

type Built = ReturnType<typeof buildFaultRule>;

function valueOf(result: Built) {
    if (!result.ok) {
        throw new Error(`unexpected errors: ${JSON.stringify(result.errors)}`);
    }

    return result.value;
}

function errorsOf(result: Built) {
    return result.ok ? {} : result.errors;
}

describe('buildFaultRule: valid payloads', () => {
    it('builds an error rule without optional keys', () => {
        const value = valueOf(buildFaultRule(base));

        expect(value).toEqual({
            id: 'my-rule',
            name: '发送必败',
            enabled: true,
            method: 'message.send*',
            effect: { type: 'error', message: '网络超时' },
        });
        expect('scope' in value).toBe(false);
        expect('remaining' in value).toBe(false);
    });

    it('builds a delay rule', () => {
        expect(
            valueOf(buildFaultRule({ ...base, effectType: 'delay', ms: '2000' })).effect,
        ).toEqual({
            type: 'delay',
            ms: 2000,
        });
        expect(valueOf(buildFaultRule({ ...base, effectType: 'delay', ms: '0' })).effect).toEqual({
            type: 'delay',
            ms: 0,
        });
        expect(
            valueOf(
                buildFaultRule({ ...base, effectType: 'delay', ms: String(MAX_FAULT_DELAY_MS) }),
            ).effect,
        ).toEqual({
            type: 'delay',
            ms: MAX_FAULT_DELAY_MS,
        });
    });

    it('builds a probability rule with its nested error', () => {
        const value = valueOf(
            buildFaultRule({
                ...base,
                effectType: 'probability',
                probability: '0.3',
                probabilityMessage: '随机失败',
            }),
        );

        expect(value.effect).toEqual({
            type: 'probability',
            probability: 0.3,
            effect: { type: 'error', message: '随机失败' },
        });
    });

    it('expresses the scope for each conversation kind', () => {
        expect(
            valueOf(buildFaultRule({ ...base, scopeKind: 'group', scopeGroupId: '30001' })).scope,
        ).toEqual({
            kind: 'group',
            groupId: 30001,
        });
        expect(
            valueOf(buildFaultRule({ ...base, scopeKind: 'private', scopePeerUin: '20001' })).scope,
        ).toEqual({
            kind: 'private',
            peerUin: 20001,
        });
        expect(
            valueOf(buildFaultRule({ ...base, scopeKind: 'temp', scopePeerUin: '20001' })).scope,
        ).toEqual({
            kind: 'temp',
            peerUin: 20001,
        });
        expect('scope' in valueOf(buildFaultRule({ ...base, scopeKind: 'none' }))).toBe(false);
    });

    it('keeps a remaining count and drops the key when blank', () => {
        expect(valueOf(buildFaultRule({ ...base, remaining: '5' })).remaining).toBe(5);
        expect(valueOf(buildFaultRule({ ...base, remaining: ' 0 ' })).remaining).toBe(0);
        expect('remaining' in valueOf(buildFaultRule({ ...base, remaining: '' }))).toBe(false);
    });

    it('trims id, name and method and keeps the enabled flag', () => {
        const value = valueOf(
            buildFaultRule({
                ...base,
                id: '  x-1 ',
                name: ' 名字 ',
                method: ' * ',
                enabled: false,
            }),
        );

        expect(value).toMatchObject({ id: 'x-1', name: '名字', method: '*', enabled: false });
    });
});

describe('buildFaultRule: validation mirrors the backend', () => {
    it('rejects malformed method patterns', () => {
        // A bare area such as `message` is valid, so only the broken shapes are listed here.
        for (const method of [
            '',
            'message..send',
            '1message.send',
            'message.send group',
            'message.send!',
            '.send',
            '*send',
        ]) {
            expect(errorsOf(buildFaultRule({ ...base, method }))).toEqual({
                method: expect.stringContaining('格式无效'),
            });
        }
    });

    it('accepts every documented method shape', () => {
        for (const method of [
            '*',
            'message',
            'message.*',
            'message.send*',
            'message.sendGroup',
            'groupAdmin.*',
        ]) {
            expect(buildFaultRule({ ...base, method }).ok).toBe(true);
        }
    });

    it('rejects delays outside 0–60000 ms', () => {
        for (const ms of ['-1', '60001', 'abc', '']) {
            expect(errorsOf(buildFaultRule({ ...base, effectType: 'delay', ms }))).toEqual({
                ms: expect.stringContaining('延迟必须是 0～60000'),
            });
        }

        expect(errorsOf(buildFaultRule({ ...base, effectType: 'delay', ms: '60000' }))).toEqual({});
    });

    it('rejects probabilities outside (0, 1]', () => {
        for (const probability of ['0', '-0.1', '1.5', '', 'abc']) {
            expect(
                errorsOf(
                    buildFaultRule({
                        ...base,
                        effectType: 'probability',
                        probability,
                        probabilityMessage: '随机失败',
                    }),
                ),
            ).toEqual({ probability: expect.stringContaining('概率必须是大于 0 且不超过 1') });
        }

        expect(
            valueOf(
                buildFaultRule({
                    ...base,
                    effectType: 'probability',
                    probability: '1',
                    probabilityMessage: 'x',
                }),
            ).effect,
        ).toMatchObject({
            probability: 1,
        });
    });

    it('requires the error text for error and probability rules', () => {
        expect(errorsOf(buildFaultRule({ ...base, message: '   ' }))).toEqual({
            message: expect.stringContaining('请填写抛出的错误信息'),
        });
        expect(
            errorsOf(
                buildFaultRule({
                    ...base,
                    effectType: 'probability',
                    probability: '0.5',
                    probabilityMessage: '',
                }),
            ),
        ).toEqual({ probabilityMessage: expect.stringContaining('请填写失败时抛出的错误信息') });
        expect(errorsOf(buildFaultRule({ ...base, message: 'x'.repeat(257) }))).toEqual({
            message: expect.stringContaining('256'),
        });
    });

    it('rejects an id with the wrong characters or length', () => {
        for (const id of ['', 'has space', '有中文', 'a'.repeat(65), 'bad/id']) {
            expect(errorsOf(buildFaultRule({ ...base, id }))).toEqual({
                id: expect.stringContaining('id 只能包含'),
            });
        }

        expect(errorsOf(buildFaultRule({ ...base, name: 'n'.repeat(65) }))).toEqual({
            name: expect.stringContaining('名称不能超过 64 个字符'),
        });
    });

    it('rejects a scope without a target', () => {
        expect(errorsOf(buildFaultRule({ ...base, scopeKind: 'group' }))).toEqual({
            scopeGroupId: expect.stringContaining('群号'),
        });
        expect(
            errorsOf(buildFaultRule({ ...base, scopeKind: 'private', scopePeerUin: '12' })),
        ).toEqual({
            scopePeerUin: expect.stringContaining('QQ 号'),
        });
    });

    it('rejects a remaining count that is not a non-negative integer', () => {
        for (const remaining of ['-1', '1.5', 'abc']) {
            expect(errorsOf(buildFaultRule({ ...base, remaining }))).toEqual({
                remaining: expect.stringContaining('非负整数'),
            });
        }
    });

    it('reports every problem at once', () => {
        const errors = errorsOf(
            buildFaultRule({
                ...base,
                id: 'a b',
                method: 'nope!',
                effectType: 'delay',
                ms: '-1',
                remaining: '-1',
            }),
        );

        expect(Object.keys(errors).sort()).toEqual(['id', 'method', 'ms', 'remaining']);
    });
});

describe('fault rule ids and presets', () => {
    it('picks the first free rule-N id', () => {
        expect(nextFaultRuleId([])).toBe('rule-1');
        expect(nextFaultRuleId(['rule-1', 'rule-2'])).toBe('rule-3');
        expect(nextFaultRuleId(['rule-1', 'rule-3'])).toBe('rule-2');
    });

    it('seeds a new custom form with defaults and a free id', () => {
        const form = emptyFaultForm(['rule-1']);

        expect(form).toMatchObject({
            id: 'rule-2',
            method: 'message.send*',
            scopeKind: 'none',
            effectType: 'error',
            enabled: true,
            remaining: '',
        });
    });

    it('knows the three preset ids', () => {
        expect(isPresetFault('send-fail-once')).toBe(true);
        expect(isPresetFault('send-delay-2s')).toBe(true);
        expect(isPresetFault('send-fail-30')).toBe(true);
        expect(isPresetFault('my-rule')).toBe(false);
    });
});

describe('faultFormFromRule', () => {
    const rules: MockFaultRule[] = [
        {
            id: 'send-fail-once',
            name: '下一次发送失败',
            enabled: false,
            method: 'message.send*',
            effect: { type: 'error', message: '发送失败（mock 注入）' },
            remaining: 1,
            hits: 3,
        },
        {
            id: 'send-delay-2s',
            name: '所有发送延迟 2 秒',
            enabled: true,
            method: 'message.send*',
            effect: { type: 'delay', ms: 2000 },
            hits: 0,
        },
        {
            id: 'scoped',
            name: '只在这个群',
            enabled: true,
            method: 'groupAdmin.setName',
            scope: { kind: 'group', groupId: 30001 },
            effect: {
                type: 'probability',
                probability: 0.25,
                effect: { type: 'error', message: '随机失败' },
            },
            remaining: 0,
            hits: 9,
            lastFiredAt: 1_800_000_000_000,
        },
    ];

    it('round-trips every effect kind without the hit statistics', () => {
        for (const rule of rules) {
            const editable = Object.fromEntries(
                Object.entries(rule).filter(
                    (entry) => entry[0] !== 'hits' && entry[0] !== 'lastFiredAt',
                ),
            );

            expect(valueOf(buildFaultRule(faultFormFromRule(rule)))).toEqual(editable);
        }
    });

    it('reads a temporary scope back into its own field', () => {
        const form = faultFormFromRule({
            ...rules[2]!,
            scope: { kind: 'temp', peerUin: 20001, groupId: 30001 },
        });

        expect(form.scopeKind).toBe('temp');
        expect(form.scopePeerUin).toBe('20001');
        expect(valueOf(buildFaultRule(form)).scope).toEqual({ kind: 'temp', peerUin: 20001 });
    });
});

describe('fault summaries', () => {
    it('describes each effect kind', () => {
        expect(describeFaultEffect({ type: 'error', message: '网络超时' })).toBe('错误：网络超时');
        expect(describeFaultEffect({ type: 'delay', ms: 2000 })).toBe('延迟：2000 ms');
        expect(
            describeFaultEffect({
                type: 'probability',
                probability: 0.3,
                effect: { type: 'error', message: '随机失败' },
            }),
        ).toBe('概率 0.3 错误：随机失败');
    });

    it('describes the scope', () => {
        expect(describeFaultScope(undefined)).toBe('全部会话');
        expect(describeFaultScope({ kind: 'group', groupId: 30001 })).toBe('群 30001');
        expect(describeFaultScope({ kind: 'private', peerUin: 20001 })).toBe('私聊 20001');
        expect(describeFaultScope({ kind: 'temp', peerUin: 20001 })).toBe('临时会话 20001');
        expect(describeFaultScope({ kind: 'temp', peerUin: 20001, groupId: 30001 })).toBe(
            '临时会话 20001（群 30001）',
        );
    });

    it('distinguishes unlimited, remaining and exhausted rules', () => {
        expect(describeFaultRemaining({})).toBe('不限');
        expect(describeFaultRemaining({ remaining: 3 })).toBe('剩余 3 次');
        expect(describeFaultRemaining({ remaining: 0 })).toBe('剩余 0 次（不再触发）');
    });

    it('formats the Unix-second timestamp and an unset one', () => {
        expect(formatFaultFiredAt(undefined)).toBe('—');
        expect(formatFaultFiredAt(new Date(2026, 11, 27, 9, 5, 7).getTime() / 1000)).toBe(
            '2026-12-27 09:05:07',
        );
    });
});
