/**
 * The protocol `MessageElement` as the WebUI receives it in JSON. The WebUI
 * only renders these, so the shape is open: `type` discriminates, every other
 * field is read defensively.
 */
export interface MessageElement {
    type: string;
    [field: string]: unknown;
}

function text(element: MessageElement, field: string): string {
    const value = element[field];
    return typeof value === 'string' ? value : '';
}

function flag(element: MessageElement, field: string): boolean {
    return element[field] === true;
}

function number_(element: MessageElement, field: string): number | undefined {
    const value = element[field];
    return typeof value === 'number' ? value : undefined;
}

/** The stored media reference of a media element, if it has one. */
export function elementMediaReference(element: MessageElement): string | undefined {
    switch (element.type) {
        case 'image':
            return text(element, 'imageUrl') || text(element, 'url') || undefined;
        case 'record':
        case 'video':
        case 'file':
            return text(element, 'url') || undefined;
        default:
            return undefined;
    }
}

/** Human label for an element; what the chat bubble shows when it cannot render more. */
export function elementLabel(element: MessageElement): string {
    switch (element.type) {
        case 'text':
            return text(element, 'text');

        case 'at': {
            const mention = text(element, 'text');

            if (mention.trim()) {
                return mention;
            }

            const target = number_(element, 'targetUin') ?? 0;
            return `@${target === 0 ? '全体成员' : target} `;
        }

        case 'face':
            return `[表情 ${number_(element, 'faceId') ?? '?'}]`;
        case 'reply':
            return '[回复]';
        case 'json':
            return '[卡片消息]';
        case 'xml':
            return '[XML 卡片]';
        case 'markdown':
            return text(element, 'text');
        case 'inline_keyboard':
            return '[键盘按钮]';
        case 'forward':
            return '[合并转发]';
        case 'image':
            return flag(element, 'flash') ? '[闪照]' : '[图片]';
        case 'record':
            return '[语音]';
        case 'video':
            return '[视频]';

        case 'mface': {
            const label = text(element, 'text').trim();
            return label ? `[${label}]` : '[商城表情]';
        }

        case 'file': {
            const name = text(element, 'fileName');
            return name ? `[文件] ${name}` : '[文件]';
        }

        case 'poke':
            return '[窗口抖动]';
        case 'flash_file':
            return '[闪传文件]';
        default:
            return `[未支持：${element.type}]`;
    }
}

/** Element types the mock chat can render beyond a label. */
export const RENDERABLE_ELEMENT_TYPES: ReadonlySet<string> = new Set([
    'text',
    'at',
    'reply',
    'image',
    'record',
    'video',
    'file',
    'face',
    'markdown',
]);

export function isRenderableElement(element: MessageElement): boolean {
    return RENDERABLE_ELEMENT_TYPES.has(element.type);
}
