import { describe, expect, it } from 'vitest';
import {
    chatHighlightOf,
    chatLinkOf,
    conversationKeyOf,
} from '../src/lib/debug-activity-conversation';
import { modeAllows } from '../src/contexts/RuntimeModeContext';
import { navItemsForMode, navMetaForPath } from '../src/components/layout/sidebar';
import { elementLabel, elementMediaReference } from '../src/lib/api/mock-element';
import { formatMockDateTime, formatMockTime } from '../src/lib/api/mock-types';

describe('debug activity conversation mapping', () => {
    it('maps events and actions onto mock conversation keys', () => {
        expect(
            conversationKeyOf({
                kind: 'event',
                uin: '1',
                event: { post_type: 'message', message_type: 'group', group_id: 30001 },
            }),
        ).toBe('g_30001');
        expect(
            conversationKeyOf({
                kind: 'event',
                uin: '1',
                event: { post_type: 'message', message_type: 'private', user_id: 20001 },
            }),
        ).toBe('u_20001');
        expect(
            conversationKeyOf({
                kind: 'event',
                uin: '1',
                event: {
                    post_type: 'message_sent',
                    message_type: 'private',
                    user_id: 1234567890,
                    target_id: 20001,
                },
            }),
        ).toBe('u_20001');
        expect(
            conversationKeyOf({
                kind: 'event',
                uin: '1',
                event: { post_type: 'notice', notice_type: 'group_ban', group_id: 30002 },
            }),
        ).toBe('g_30002');
        expect(
            conversationKeyOf({
                kind: 'event',
                uin: '1',
                event: { post_type: 'meta_event', meta_event_type: 'heartbeat' },
            }),
        ).toBeUndefined();
        expect(
            conversationKeyOf({
                kind: 'action',
                uin: '1',
                action: 'send_group_msg',
                params: { group_id: 30001 },
                response: {},
            }),
        ).toBe('g_30001');
        expect(
            conversationKeyOf({
                kind: 'action',
                uin: '1',
                action: 'send_private_msg',
                params: { user_id: '20002' },
                response: {},
            }),
        ).toBe('u_20002');
        expect(
            conversationKeyOf({
                kind: 'action',
                uin: '1',
                action: 'send_msg',
                params: { message_type: 'private', user_id: 20004, group_id: 30001 },
                response: {},
            }),
        ).toBe('t_20004_30001');
        expect(
            conversationKeyOf({
                kind: 'action',
                uin: '1',
                action: 'get_login_info',
                params: {},
                response: {},
            }),
        ).toBeUndefined();
    });

    it('links only successful send actions that returned a message id', () => {
        const ok = {
            kind: 'action',
            uin: '1',
            action: 'send_group_msg',
            params: { group_id: 30001 },
            response: { status: 'ok', data: { message_id: -42 } },
        } as const;
        const failed = { ...ok, response: { status: 'failed', retcode: 100 } } as const;
        const other = { ...ok, action: 'set_group_ban' } as const;

        expect(chatHighlightOf(ok)).toBe(-42);
        expect(chatLinkOf(ok)).toEqual({ conversation: 'g_30001', highlight: -42 });
        expect(chatLinkOf(failed)).toBeNull();
        expect(chatLinkOf(other)).toBeNull();
        expect(
            chatLinkOf({ kind: 'event', uin: '1', event: { post_type: 'message', group_id: 1 } }),
        ).toBeNull();
    });
});

describe('runtime-mode navigation', () => {
    it('shows every unrestricted entry and gates the mode-specific ones', () => {
        expect(modeAllows('real', undefined)).toBe(true);
        expect(modeAllows('unknown', ['real'])).toBe(true);
        expect(modeAllows('unknown', ['mock'])).toBe(false);
        expect(modeAllows('mock', ['mock'])).toBe(true);
        expect(modeAllows('mock', ['real'])).toBe(false);

        const real = navItemsForMode('real').map((item) => item.to);
        const mock = navItemsForMode('mock').map((item) => item.to);
        expect(real).toEqual(['/', '/processes', '/config', '/logs', '/debug', '/settings']);
        expect(mock).toContain('/mock/chat');
        expect(mock).not.toContain('/processes');
        expect(real).not.toContain('/mock/chat');
    });

    it('resolves nav metadata for the whole mock family', () => {
        expect(navMetaForPath('/mock/chat')?.label).toBe('Mock 对话');
        expect(navMetaForPath('/mock/contacts')?.to).toBe('/mock/chat');
        expect(navMetaForPath('/mock/events')?.label).toBe('Mock 对话');
        expect(navMetaForPath('/settings')?.label).toBe('系统设置');
        expect(navMetaForPath('/nope')).toBeUndefined();
    });
});

describe('mock element helpers', () => {
    it('labels every element type, including unsupported ones', () => {
        expect(elementLabel({ type: 'text', text: 'hi' })).toBe('hi');
        expect(elementLabel({ type: 'at', targetUin: 0 })).toBe('@全体成员 ');
        expect(elementLabel({ type: 'at', targetUin: 20001, text: '@夜雨声烦 ' })).toBe(
            '@夜雨声烦 ',
        );
        expect(elementLabel({ type: 'image' })).toBe('[图片]');
        expect(elementLabel({ type: 'image', flash: true })).toBe('[闪照]');
        expect(elementLabel({ type: 'file', fileName: 'a.txt' })).toBe('[文件] a.txt');
        expect(elementLabel({ type: 'inline_keyboard' })).toBe('[键盘按钮]');
        expect(elementLabel({ type: 'holography' })).toBe('[未支持：holography]');
    });

    it('reads media references only from media elements', () => {
        expect(elementMediaReference({ type: 'image', imageUrl: 'mock://media/a' })).toBe(
            'mock://media/a',
        );
        expect(elementMediaReference({ type: 'image', url: 'mock://media/b' })).toBe(
            'mock://media/b',
        );
        expect(elementMediaReference({ type: 'video', url: 'mock://media/c' })).toBe(
            'mock://media/c',
        );
        expect(elementMediaReference({ type: 'text', url: 'x' })).toBeUndefined();
    });

    it('formats mock timestamps', () => {
        const unix = new Date(2026, 0, 2, 3, 4, 5).getTime() / 1000;
        expect(formatMockTime(unix)).toBe('03:04:05');
        expect(formatMockDateTime(unix)).toBe('2026-01-02 03:04:05');
    });
});
