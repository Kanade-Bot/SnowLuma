import type { MockGroup } from '@/lib/api/mock-types';
import type { ApiClient } from '@/lib/api/types';
import { parseUin } from './shared';

export type GroupPatch = Parameters<ApiClient['mock']['updateGroup']>[1];

export interface GroupCreateValue {
    groupId: number;
    name: string;
    ownerUin: number;
    memberMax?: number;
}

/** Only the changed fields, with human names for the notice. */
export interface GroupEditValue {
    patch: GroupPatch;
    changed: string[];
}

export interface GroupFormState {
    groupId: string;
    name: string;
    ownerUin: string;
    memberMax: string;
    announcement: string;
    description: string;
    remark: string;
}

export type GroupFormErrors = Partial<
    Record<'groupId' | 'name' | 'ownerUin' | 'memberMax', string>
>;

/** The backend's limit for the member cap; 0 or blank means its default of 200. */
const MAX_MEMBER_CAP = 2000;
const MAX_NAME = 64;

export function emptyGroupForm(): GroupFormState {
    return {
        groupId: '',
        name: '',
        ownerUin: '',
        memberMax: '200',
        announcement: '',
        description: '',
        remark: '',
    };
}

export function groupFormFromGroup(group: MockGroup): GroupFormState {
    return {
        groupId: String(group.groupId),
        name: group.name,
        ownerUin: String(group.ownerUin),
        memberMax: String(group.memberMax),
        announcement: group.announcement,
        description: group.description,
        remark: group.remark,
    };
}

function memberMaxOf(raw: string, errors: GroupFormErrors): number | undefined {
    const trimmed = raw.trim();

    if (!trimmed || trimmed === '0') {
        return undefined;
    }

    const parsed = Number(trimmed);

    if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_MEMBER_CAP) {
        errors.memberMax = `群人数上限必须是 0～${MAX_MEMBER_CAP} 的整数，0 表示默认`;
        return undefined;
    }

    return parsed;
}

export function buildGroupCreate(
    form: GroupFormState,
): { ok: true; value: GroupCreateValue } | { ok: false; errors: GroupFormErrors } {
    const errors: GroupFormErrors = {};
    const groupId = parseUin(form.groupId.trim());
    const ownerUin = parseUin(form.ownerUin.trim());
    const name = form.name.trim();

    if (groupId === null) {
        errors.groupId = '群号必须是 5～10 位数字，且不超过 4294967295';
    }

    if (ownerUin === null) {
        errors.ownerUin = '请选择群主（5～10 位数字的 QQ 号）';
    }

    if (!name) {
        errors.name = '群名不能为空';
    } else if (name.length > MAX_NAME) {
        errors.name = `群名不能超过 ${MAX_NAME} 个字符`;
    }

    const memberMax = memberMaxOf(form.memberMax, errors);

    if (groupId === null || ownerUin === null || errors.name || errors.memberMax) {
        return { ok: false, errors };
    }

    return {
        ok: true,
        value: { groupId, name, ownerUin, ...(memberMax !== undefined ? { memberMax } : {}) },
    };
}

/**
 * Only the fields that actually changed. A rename always reaches the bot as a
 * `group_name_change` notice, so an untouched name must not be re-sent.
 */
export function buildGroupPatch(
    group: MockGroup,
    form: GroupFormState,
): { ok: true; value: GroupEditValue } | { ok: false; errors: GroupFormErrors } {
    const errors: GroupFormErrors = {};
    const name = form.name.trim();

    if (!name) {
        errors.name = '群名不能为空';
    } else if (name.length > MAX_NAME) {
        errors.name = `群名不能超过 ${MAX_NAME} 个字符`;
    }

    const memberMax = memberMaxOf(form.memberMax, errors);

    if (errors.name || errors.memberMax) {
        return { ok: false, errors };
    }

    const patch: GroupPatch = {};
    const changed: string[] = [];

    if (name !== group.name) {
        patch.name = name;
        changed.push('群名');
    }

    if (form.announcement !== group.announcement) {
        patch.announcement = form.announcement;
        changed.push('公告');
    }

    if (form.description !== group.description) {
        patch.description = form.description;
        changed.push('简介');
    }

    if (form.remark !== group.remark) {
        patch.remark = form.remark;
        changed.push('群备注');
    }

    if (memberMax !== undefined && memberMax !== group.memberMax) {
        patch.memberMax = memberMax;
        changed.push('人数上限');
    }

    return { ok: true, value: { patch, changed } };
}
