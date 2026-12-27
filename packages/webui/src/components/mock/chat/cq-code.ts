import { elementMediaReference, type MessageElement } from '@/lib/api/mock-element';
import { mockMediaSrc } from '@/lib/api/mock-types';

/** The CQ-code escapes the OneBot layer uses, for text and parameter values alike. */
export function escapeCqText(text: string): string {
    return text
        .replaceAll('&', '&amp;')
        .replaceAll('[', '&#91;')
        .replaceAll(']', '&#93;')
        .replaceAll(',', '&#44;');
}

function stringField(element: MessageElement, field: string): string {
    const value = element[field];

    return typeof value === 'string' ? value : '';
}

function numberField(element: MessageElement, field: string): number | undefined {
    const value = element[field];

    return typeof value === 'number' ? value : undefined;
}

function mediaParam(element: MessageElement): string {
    return escapeCqText(mockMediaSrc(elementMediaReference(element)) ?? '');
}

/** The stored message as a CQ-code string, the way OneBot string-format clients write it. */
export function elementsToCq(elements: readonly MessageElement[]): string {
    return elements.map(elementToCq).join('');
}

function elementToCq(element: MessageElement): string {
    switch (element.type) {
        case 'text':
            return escapeCqText(stringField(element, 'text'));

        case 'at': {
            const qq =
                element.targetUin === 0 || element.uid === 'all'
                    ? 'all'
                    : escapeCqText(String(numberField(element, 'targetUin') ?? ''));
            return `[CQ:at,qq=${qq}]`;
        }

        case 'face':
            return `[CQ:face,id=${numberField(element, 'faceId') ?? 0}]`;

        case 'reply': {
            const id = element.replyMessageId;
            return `[CQ:reply,id=${escapeCqText(typeof id === 'number' || typeof id === 'string' ? String(id) : '')}]`;
        }

        case 'image':
            return `[CQ:image,file=${mediaParam(element)}]`;
        case 'record':
        case 'video':
        case 'file':
            return `[CQ:${element.type},file=${mediaParam(element)}]`;
        case 'json':
            return `[CQ:json,data=${escapeCqText(stringField(element, 'text'))}]`;
        case 'xml':
            return `[CQ:xml,data=${escapeCqText(stringField(element, 'text'))}]`;
        case 'forward':
            return `[CQ:forward,id=${escapeCqText(stringField(element, 'resId'))}]`;
        case 'poke':
            return `[CQ:poke,type=${numberField(element, 'subType') ?? 0}]`;
        default:
            return `[CQ:${element.type}]`;
    }
}
