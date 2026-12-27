import type { MockUser } from '@/lib/api/mock-types';

/** The backend generates ids at or above this base, walking the space on a seeded stride. */
export const GENERATED_UIN_BASE = 21000;
export const GENERATE_COUNT_MIN = 1;
export const GENERATE_COUNT_MAX = 5000;

export interface GenerateFormState {
    count: string;
    seed: string;
    friend: boolean;
}

export interface GenerateFormValue {
    count: number;
    seed: string;
    friend?: boolean;
}

export function emptyGenerateForm(): GenerateFormState {
    return { count: '20', seed: 'mock-seed', friend: false };
}

export function parseGenerateForm(
    form: GenerateFormState,
):
    | { ok: true; value: GenerateFormValue }
    | { ok: false; errors: { count?: string; seed?: string } } {
    const errors: { count?: string; seed?: string } = {};
    const countText = form.count.trim();
    const parsed = countText ? Number(countText) : NaN;
    const count =
        Number.isInteger(parsed) && parsed >= GENERATE_COUNT_MIN && parsed <= GENERATE_COUNT_MAX
            ? parsed
            : null;

    if (count === null) {
        errors.count = `生成数量必须是 ${GENERATE_COUNT_MIN}～${GENERATE_COUNT_MAX} 的整数`;
    }

    const seed = form.seed.trim();

    if (!seed) {
        errors.seed = '请填写种子文字，相同的种子会得到相同的一批用户';
    } else if (seed.length > 256) {
        errors.seed = '种子不能超过 256 个字符';
    }

    if (count === null || errors.seed) {
        return { ok: false, errors };
    }

    return {
        ok: true,
        value: { count, seed, ...(form.friend ? { friend: true } : {}) },
    };
}

/** How many users a generation added and the id span they took. */
export function describeGenerated(users: readonly MockUser[]): string {
    if (users.length === 0) {
        return '没有创建任何用户';
    }

    const uins = users.map((user) => user.uin);
    const low = Math.min(...uins);
    const high = Math.max(...uins);

    return users.length === 1
        ? `已创建 1 个用户（${low}）`
        : `已创建 ${users.length} 个用户（QQ 号 ${low}～${high}）`;
}
