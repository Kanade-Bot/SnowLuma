/** Import bodies may be whole-world exports up to the backend's 64 MB limit. */
export const WORLD_IMPORT_MAX_BYTES = 64 * 1024 * 1024;

export type ParsedWorldFile = { ok: true; value: unknown } | { ok: false; error: string };

/**
 * Reads an exported world before it is sent to `importWorld`. Only the JSON
 * shape is checked here; the backend validates the content and reports, for
 * example, a bot QQ number that differs from the running one.
 */
export function parseWorldFile(text: string): ParsedWorldFile {
    let parsed: unknown;

    try {
        parsed = JSON.parse(text);
    } catch (error) {
        return {
            ok: false,
            error: `文件不是有效的 JSON：${error instanceof Error ? error.message : String(error)}`,
        };
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { ok: false, error: '导入文件必须是一个 JSON 对象（mock 世界导出文件）' };
    }

    return { ok: true, value: parsed };
}

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

/** `mock-world-<timestamp>.json` with a filesystem-safe timestamp. */
export function worldExportFilename(now = new Date()): string {
    const stamp = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
    const time = [pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds())].join('-');
    return `mock-world-${stamp}-${time}.json`;
}
