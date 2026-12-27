import type { MockMember } from '@/lib/api/mock-types';
import type { ApiClient } from '@/lib/api/types';
import { isMuted, MUTE_PERMANENT, nowSeconds } from './shared';

export type MemberPatch = Parameters<ApiClient['mock']['updateMember']>[2];

/** `keep` leaves the mute alone; the rest are the choices offered for a new mute. */
export type MuteChoice = 'keep' | 'none' | '600' | '3600' | '86400' | 'permanent';

export const MUTE_OPTIONS: ReadonlyArray<{ value: MuteChoice; label: string }> = [
    { value: 'keep', label: '保持现状' },
    { value: 'none', label: '解除禁言' },
    { value: '600', label: '禁言 10 分钟' },
    { value: '3600', label: '禁言 1 小时' },
    { value: '86400', label: '禁言 1 天' },
    { value: 'permanent', label: '永久禁言' },
];

type TimedMuteChoice = Exclude<MuteChoice, 'keep' | 'none' | 'permanent'>;

const TIMED_MUTES: Record<TimedMuteChoice, { seconds: number; label: string }> = {
    '600': { seconds: 600, label: '禁言 10 分钟' },
    '3600': { seconds: 3600, label: '禁言 1 小时' },
    '86400': { seconds: 86400, label: '禁言 1 天' },
};

export interface MemberFormState {
    card: string;
    title: string;
    /** The owner's role changes only through a transfer, so it is not offered. */
    role: 'admin' | 'member';
    mute: MuteChoice;
}

export type MemberFormErrors = Partial<Record<'card' | 'title', string>>;

/** Only the changed fields, with human names for the notice. */
export interface MemberEditValue {
    patch: MemberPatch;
    changed: string[];
}

const MAX_CARD = 64;
const MAX_TITLE = 18;

export function memberFormFromMember(member: MockMember): MemberFormState {
    return {
        card: member.card,
        title: member.title,
        role: member.role === 'owner' ? 'admin' : member.role,
        // A muted member must not be unmuted by an unrelated edit, so keep it unless asked.
        mute: isMuted(member.shutUpUntil) ? 'keep' : 'none',
    };
}

/**
 * The fields that changed. The caller adds `operatorUin`: the backend names
 * that member in the resulting notice. Mutes are expressed as an expiry
 * because that is what the route takes; `shutUpUntil: 0` lifts one.
 */
export function buildMemberPatch(
    member: MockMember,
    form: MemberFormState,
    now = nowSeconds(),
): { ok: true; value: MemberEditValue } | { ok: false; errors: MemberFormErrors } {
    const errors: MemberFormErrors = {};

    if (form.card.length > MAX_CARD) {
        errors.card = `群名片不能超过 ${MAX_CARD} 个字符`;
    }

    if (form.title.length > MAX_TITLE) {
        errors.title = `群头衔不能超过 ${MAX_TITLE} 个字符`;
    }

    if (errors.card || errors.title) {
        return { ok: false, errors };
    }

    const patch: MemberPatch = {};
    const changed: string[] = [];
    const muted = isMuted(member.shutUpUntil, now);

    if (form.card !== member.card) {
        patch.card = form.card;
        changed.push('群名片');
    }

    if (form.title !== member.title) {
        patch.title = form.title;
        changed.push('群头衔');
    }

    if (member.role !== 'owner' && form.role !== member.role) {
        patch.role = form.role;
        changed.push(form.role === 'admin' ? '设为管理员' : '取消管理员');
    }

    switch (form.mute) {
        case 'keep':
            break;
        case 'none':
            if (muted) {
                patch.shutUpUntil = 0;
                changed.push('解除禁言');
            }

            break;
        case 'permanent':
            if (member.shutUpUntil !== MUTE_PERMANENT) {
                patch.shutUpUntil = MUTE_PERMANENT;
                changed.push('永久禁言');
            }

            break;

        default: {
            const timed = TIMED_MUTES[form.mute];
            patch.shutUpUntil = now + timed.seconds;
            changed.push(timed.label);
        }
    }

    return { ok: true, value: { patch, changed } };
}
