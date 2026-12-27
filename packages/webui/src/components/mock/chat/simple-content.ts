import type { MockRole, MockSendMessageInput, MockSegment, MockWorld } from '@/lib/api/mock-types';
import { findGroup, type MockConversationRef } from './conversation';

/** One inline `@name` the composer can turn into an at segment. */
export interface MentionTarget {
    uin: number;
    name: string;
}

const AT_ALL = '全体成员';

/**
 * Inline `@name` targets of a conversation: every member's card and nickname
 * (the bot included) plus the bot's account nickname. Private chats only know
 * the bot.
 */
export function mentionTargets(
    world: MockWorld | null,
    ref: MockConversationRef | null,
): MentionTarget[] {
    const targets: MentionTarget[] = [];
    const seen = new Set<string>();

    const push = (uin: number, name: string) => {
        const trimmed = name.trim();

        if (!trimmed || trimmed === AT_ALL || seen.has(trimmed)) {
            return;
        }

        seen.add(trimmed);
        targets.push({ uin, name: trimmed });
    };

    const groupId = ref?.kind === 'private' ? undefined : ref?.groupId;

    for (const member of findGroup(world, groupId)?.members ?? []) {
        push(member.uin, member.card);
        push(member.uin, member.nickname);
    }

    const bot = world?.users.find((user) => user.uin === world.botUin);

    if (bot) {
        push(bot.uin, bot.nickname);
    }

    return targets;
}

export type SimpleContent =
    | { kind: 'segments'; content: MockSegment[] }
    | { kind: 'text'; content: string; autoEscape: boolean }
    | { kind: 'cq'; content: string }
    | { kind: 'empty' }
    | { kind: 'invalid'; error: string };

export interface SimpleContentInput {
    text: string;
    /** Send the text literally even when it looks like segments or CQ codes. */
    autoEscape: boolean;
    mentions: readonly MentionTarget[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An OneBot segment array in the JSON form `MessageBuilder.toOneBot()` emits. */
export function isSegmentArray(value: unknown): value is MockSegment[] {
    return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every(
            (item) => isRecord(item) && typeof item.type === 'string' && item.type.trim() !== '',
        )
    );
}

function parseJsonArray(text: string): { ok: true; value: unknown } | { ok: false } {
    try {
        return { ok: true, value: JSON.parse(text) as unknown };
    } catch {
        return { ok: false };
    }
}

const BOUNDARY = /[\s\p{P}\p{S}]/u;

function isBoundary(text: string, index: number): boolean {
    const char = index < text.length ? text[index] : undefined;

    return char === undefined || BOUNDARY.test(char);
}

type MentionToken = { kind: 'text'; text: string } | { kind: 'at'; uin: number; name: string };

/**
 * Splits text into runs of literal text and `@name` mentions. A mention only
 * matches when `@` and the name are both surrounded by whitespace, punctuation
 * or the ends of the text, so `a@bob.com` and `@张三你好` stay literal.
 */
export function splitMentions(text: string, targets: readonly MentionTarget[]): MentionToken[] {
    const sorted = [...targets].sort((a, b) => b.name.length - a.name.length);
    const tokens: MentionToken[] = [];
    let buffer = '';
    let index = 0;

    const flush = () => {
        if (buffer) {
            tokens.push({ kind: 'text', text: buffer });
            buffer = '';
        }
    };

    while (index < text.length) {
        const char = text[index];

        if (char === '@' && (index === 0 || BOUNDARY.test(text[index - 1] ?? ''))) {
            if (
                text.startsWith(`@${AT_ALL}`, index) &&
                isBoundary(text, index + 1 + AT_ALL.length)
            ) {
                flush();
                tokens.push({ kind: 'at', uin: 0, name: AT_ALL });
                index += 1 + AT_ALL.length;
                continue;
            }

            const hit = sorted.find(
                (target) =>
                    text.startsWith(target.name, index + 1) &&
                    isBoundary(text, index + 1 + target.name.length),
            );

            if (hit) {
                flush();
                tokens.push({ kind: 'at', uin: hit.uin, name: hit.name });
                index += 1 + hit.name.length;
                continue;
            }
        }

        buffer += char;
        index += 1;
    }

    flush();
    return tokens;
}

function tokensToSegments(tokens: readonly MentionToken[]): MockSegment[] {
    const segments: MockSegment[] = [];

    for (const token of tokens) {
        if (token.kind === 'at') {
            segments.push({
                type: 'at',
                data: { qq: token.uin === 0 ? 'all' : String(token.uin) },
            });
        } else if (token.text) {
            segments.push({ type: 'text', data: { text: token.text } });
        }
    }

    return segments;
}

/**
 * Decides what the simple composer submits: a pasted segment array as
 * segments, CQ codes as the raw string for the backend to parse, inline
 * mentions as segments, and everything else as literal text.
 */
export function buildSimpleContent(input: SimpleContentInput): SimpleContent {
    const trimmed = input.text.trim();

    if (!trimmed) {
        return { kind: 'empty' };
    }

    if (input.autoEscape) {
        return { kind: 'text', content: input.text, autoEscape: true };
    }

    if (trimmed.startsWith('[')) {
        const parsed = parseJsonArray(trimmed);

        if (parsed.ok) {
            if (!Array.isArray(parsed.value)) {
                return { kind: 'invalid', error: '以 [ 开头的 JSON 必须是段数组' };
            }

            if (isSegmentArray(parsed.value)) {
                return { kind: 'segments', content: parsed.value };
            }

            return {
                kind: 'invalid',
                error: '以 [ 开头且可解析为 JSON，但不是合法的 OneBot 段数组：每一项都必须是带字符串 type 的非空对象；要按原文发送请勾选「按原文发送」',
            };
        }
    }

    if (input.text.includes('[CQ:')) {
        return { kind: 'cq', content: input.text };
    }

    const tokens = splitMentions(input.text, input.mentions);

    if (tokens.some((token) => token.kind === 'at')) {
        return { kind: 'segments', content: tokensToSegments(tokens) };
    }

    return { kind: 'text', content: input.text, autoEscape: false };
}

export interface SendInputBase {
    authorUin: number;
    /** Mock message id to quote. */
    replyTo?: string;
    /** Overrides the role reported in the group event. */
    senderRole?: MockRole;
}

/** The wire body for a built content; null when nothing can be sent. */
export function sendInputFrom(
    content: SimpleContent,
    base: SendInputBase,
): MockSendMessageInput | null {
    switch (content.kind) {
        case 'segments':
        case 'cq':
            return { ...base, content: content.content };
        case 'text':
            return { ...base, content: content.content, autoEscape: content.autoEscape };
        default:
            return null;
    }
}
