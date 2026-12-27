import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { createLogger } from '@snowluma/common/logger';
import { errorMessage, MockError } from '../errors';
import { isMockUin } from '../world/guards';

const log = createLogger('Mock.Routes');

/** Default cap on a JSON request body; the import route allows more. */
export const JSON_BODY_LIMIT = 1024 * 1024;

/** A failure with its HTTP status; `guard` turns it into `{ success: false, message }`. */
export class RouteError extends Error {
    constructor(
        readonly status: ContentfulStatusCode,
        message: string,
    ) {
        super(message);
        this.name = 'RouteError';
    }
}

export function badRequest(message: string): RouteError {
    return new RouteError(400, message);
}

export function notFound(message: string): RouteError {
    return new RouteError(404, message);
}

/** Status for the mock's own error vocabulary; anything else is a server fault. */
function statusOf(error: unknown): ContentfulStatusCode {
    if (error instanceof RouteError) {
        return error.status;
    }

    if (error instanceof MockError) {
        switch (error.code) {
            case 'MOCK_NOT_FOUND':
                return 404;
            case 'MOCK_FORBIDDEN':
                return 403;
            default:
                return 400;
        }
    }

    return 500;
}

/**
 * Wraps a handler: thrown errors become `{ success: false, message }` with a
 * matching status, and unexpected ones are logged before they are reported.
 */
export function guard(handler: (c: Context) => Promise<Response> | Response) {
    return async (c: Context): Promise<Response> => {
        try {
            return await handler(c);
        } catch (error) {
            const status = statusOf(error);

            if (status >= 500) {
                log.error(
                    'mock route failed %s %s: %s',
                    c.req.method,
                    c.req.path,
                    error instanceof Error ? (error.stack ?? error.message) : String(error),
                );
                return c.json({ success: false, message: '服务器内部错误，请查看日志' }, status);
            }

            return c.json({ success: false, message: errorMessage(error) }, status);
        }
    };
}

/** Parses a JSON object body; an empty body counts as `{}`, anything malformed is rejected. */
export async function jsonBody(
    c: Context,
    limit = JSON_BODY_LIMIT,
): Promise<Record<string, unknown>> {
    const declared = Number(c.req.header('content-length'));

    if (Number.isFinite(declared) && declared > limit) {
        throw new RouteError(413, '请求体过大');
    }

    let text: string;

    try {
        text = await c.req.text();
    } catch {
        throw badRequest('请求体读取失败');
    }

    if (!text.trim()) {
        return {};
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(text);
    } catch {
        throw badRequest('请求格式错误：需要 JSON 对象');
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw badRequest('请求格式错误：需要 JSON 对象');
    }

    return parsed as Record<string, unknown>;
}

export function requireNumber(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw badRequest(`${field} 必须是整数`);
    }

    return value;
}

export function optionalNumber(value: unknown, field: string): number | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }

    return requireNumber(value, field);
}

export function requireUin(value: unknown, field: string): number {
    if (!isMockUin(value)) {
        throw badRequest(`${field} 必须是 5～10 位数字的 QQ 号`);
    }

    return value;
}

export function optionalUin(value: unknown, field: string): number | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }

    return requireUin(value, field);
}

export function optionalString(value: unknown, field: string, max = 4096): string | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }

    if (typeof value !== 'string') {
        throw badRequest(`${field} 必须是字符串`);
    }

    if (value.length > max) {
        throw badRequest(`${field} 不能超过 ${max} 个字符`);
    }

    return value;
}

export function requireString(value: unknown, field: string, max = 4096): string {
    const text = optionalString(value, field, max);

    if (text === undefined || !text.trim()) {
        throw badRequest(`${field} 不能为空`);
    }

    return text;
}

export function optionalBoolean(value: unknown, field: string): boolean | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }

    if (typeof value !== 'boolean') {
        throw badRequest(`${field} 必须是布尔值`);
    }

    return value;
}

export function pathUin(c: Context, name: string): number {
    const raw = c.req.param(name);
    const value = Number(raw);
    return requireUin(Number.isSafeInteger(value) ? value : NaN, name);
}

export function pathId(c: Context, name: string): string {
    const raw = c.req.param(name);

    if (!raw) {
        throw notFound(`缺少路径参数 ${name}`);
    }

    return raw;
}
