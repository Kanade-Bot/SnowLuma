import { MockValidationError } from '../errors';

const UIN_PATTERN = /^\d{5,10}$/;
const MAX_UIN = 0xffffffff;
const MAX_NICKNAME_LENGTH = 128;
export const MAX_TEXT_LENGTH = 4096;

export function nowSeconds(): number {
    return Math.floor(Date.now() / 1000);
}

/** A plausible QQ number: 5–10 digits that fit in uint32, the same window `isRealUin` accepts. */
export function isMockUin(value: unknown): value is number {
    return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value > 0 &&
        value <= MAX_UIN &&
        UIN_PATTERN.test(String(value))
    );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A required, non-blank string. Returned trimmed. */
export function requireText(value: unknown, field: string, max = MAX_NICKNAME_LENGTH): string {
    if (typeof value !== 'string') {
        throw new MockValidationError(`${field}必须是字符串`);
    }

    const trimmed = value.trim();

    if (!trimmed) {
        throw new MockValidationError(`${field}不能为空`);
    }

    if (trimmed.length > max) {
        throw new MockValidationError(`${field}不能超过 ${max} 个字符`);
    }

    return trimmed;
}

/** An optional string; absent or null becomes ''. Never trimmed: cards and signs keep whitespace. */
export function optionalText(value: unknown, field: string, max = MAX_TEXT_LENGTH): string {
    if (value === undefined || value === null) {
        return '';
    }

    if (typeof value !== 'string') {
        throw new MockValidationError(`${field}必须是字符串`);
    }

    if (value.length > max) {
        throw new MockValidationError(`${field}不能超过 ${max} 个字符`);
    }

    return value;
}

/** An optional non-negative safe integer; absent or null becomes 0. */
export function optionalCount(value: unknown, field: string, max: number): number {
    if (value === undefined || value === null) {
        return 0;
    }

    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) {
        throw new MockValidationError(`${field}必须是 0～${max} 的整数`);
    }

    return value;
}
