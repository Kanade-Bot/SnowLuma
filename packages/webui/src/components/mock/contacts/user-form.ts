import type { MockUser } from '@/lib/api/mock-types';
import type { ApiClient } from '@/lib/api/types';
import { parseUin } from './shared';

export type UserCreateInput = Parameters<ApiClient['mock']['addUser']>[0];
/** Everything but the identity and the bot flag. */
export type UserPatch = Partial<Omit<MockUser, 'uin' | 'isBot'>>;

export interface UserFormState {
    uin: string;
    nickname: string;
    remark: string;
    sex: MockUser['sex'];
    age: string;
    level: string;
    sign: string;
    isFriend: boolean;
}

export type UserFormErrors = Partial<Record<'uin' | 'nickname' | 'age' | 'level', string>>;

export interface UserFormValue {
    create: UserCreateInput;
    patch: UserPatch;
}

/** Mirrors the backend limits so a typo is caught before the request leaves. */
const MAX_NICKNAME = 128;
const MAX_AGE = 200;
const MAX_LEVEL = 1024;

export function emptyUserForm(): UserFormState {
    return {
        uin: '',
        nickname: '',
        remark: '',
        sex: 'unknown',
        age: '',
        level: '',
        sign: '',
        isFriend: false,
    };
}

export function userFormFromUser(user: MockUser): UserFormState {
    return {
        uin: String(user.uin),
        nickname: user.nickname,
        remark: user.remark,
        sex: user.sex,
        age: user.age ? String(user.age) : '',
        level: user.level ? String(user.level) : '',
        sign: user.sign,
        isFriend: user.isFriend,
    };
}

function optionalCount(
    raw: string,
    field: 'age' | 'level',
    label: string,
    max: number,
    errors: UserFormErrors,
): number | undefined {
    const trimmed = raw.trim();

    if (!trimmed) {
        return undefined;
    }

    const parsed = Number(trimmed);

    if (!Number.isInteger(parsed) || parsed < 0 || parsed > max) {
        errors[field] = `${label}必须是 0～${max} 的整数，留空表示 0`;
        return undefined;
    }

    return parsed;
}

/**
 * Turns the form into an `addUser` body and an `updateUser` patch. With
 * `friend: false` the friend flag is left out, which is how the bot's own
 * profile is edited (the backend refuses a bot that is its own friend).
 */
export function buildUserInput(
    form: UserFormState,
    options: { friend: boolean },
): { ok: true; value: UserFormValue } | { ok: false; errors: UserFormErrors } {
    const errors: UserFormErrors = {};
    const uin = parseUin(form.uin.trim());

    if (uin === null) {
        errors.uin = 'QQ 号必须是 5～10 位数字，且不超过 4294967295';
    }

    const nickname = form.nickname.trim();

    if (!nickname) {
        errors.nickname = '昵称不能为空';
    } else if (nickname.length > MAX_NICKNAME) {
        errors.nickname = `昵称不能超过 ${MAX_NICKNAME} 个字符`;
    }

    const age = optionalCount(form.age, 'age', '年龄', MAX_AGE, errors);
    const level = optionalCount(form.level, 'level', '等级', MAX_LEVEL, errors);

    if (uin === null || errors.nickname || errors.age || errors.level) {
        return { ok: false, errors };
    }

    const shared = {
        nickname,
        remark: form.remark,
        sex: form.sex,
        sign: form.sign,
        ...(age !== undefined ? { age } : {}),
        ...(level !== undefined ? { level } : {}),
        ...(options.friend ? { isFriend: form.isFriend } : {}),
    };

    return {
        ok: true,
        value: {
            create: { uin, ...shared },
            patch: shared,
        },
    };
}
