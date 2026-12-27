import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadBinarySource } from '@snowluma/protocol/highway/utils';
import { MockNotFoundError, MockValidationError } from '../errors';
import type { MockMediaRecord } from '../world/types';

/** One media object the mock keeps for display and for bots to download. */
export const MOCK_MEDIA_MAX_BYTES = 64 * 1024 * 1024;
/** Unauthenticated WebUI path; bots fetch segments' `url` from here. */
export const MOCK_MEDIA_PATH = '/mock-media/';
/** Scheme used inside stored elements so the public base can change between runs. */
const MEDIA_SCHEME = 'mock://media/';
const MEDIA_ID = /^[0-9a-f]{32}$/;

export function isMediaId(value: unknown): value is string {
    return typeof value === 'string' && MEDIA_ID.test(value);
}

export function mediaReference(id: string): string {
    return `${MEDIA_SCHEME}${id}`;
}

export function mediaWebPath(id: string): string {
    return `${MOCK_MEDIA_PATH}${id}`;
}

/** Accepts the stored scheme, the WebUI path, or any absolute URL ending in the public path. */
export function mediaIdFromReference(value: string): string | undefined {
    const trimmed = value.trim();
    const index = trimmed.indexOf('/mock-media/');
    const id = trimmed.startsWith(MEDIA_SCHEME)
        ? trimmed.slice(MEDIA_SCHEME.length)
        : index >= 0
          ? trimmed.slice(index + MOCK_MEDIA_PATH.length)
          : '';

    const clean = id.split(/[?#]/)[0] ?? '';
    return MEDIA_ID.test(clean) ? clean : undefined;
}

const MAGIC: Array<{ bytes: number[]; offset?: number; mime: string }> = [
    { bytes: [0x89, 0x50, 0x4e, 0x47], mime: 'image/png' },
    { bytes: [0xff, 0xd8, 0xff], mime: 'image/jpeg' },
    { bytes: [0x47, 0x49, 0x46, 0x38], mime: 'image/gif' },
    { bytes: [0x42, 0x4d], mime: 'image/bmp' },
    { bytes: [0x57, 0x45, 0x42, 0x50], offset: 8, mime: 'image/webp' },
    { bytes: [0x52, 0x49, 0x46, 0x46], offset: 0, mime: 'application/riff' },
    { bytes: [0x66, 0x74, 0x79, 0x70], offset: 4, mime: 'video/mp4' },
    { bytes: [0x4f, 0x67, 0x67, 0x53], mime: 'audio/ogg' },
    { bytes: [0x49, 0x44, 0x33], mime: 'audio/mpeg' },
    { bytes: [0xff, 0xfb], mime: 'audio/mpeg' },
    { bytes: [0xff, 0xf3], mime: 'audio/mpeg' },
    { bytes: [0xff, 0xf2], mime: 'audio/mpeg' },
    { bytes: [0x23, 0x21, 0x41, 0x4d, 0x52], mime: 'audio/amr' },
    { bytes: [0x23, 0x21, 0x53, 0x49, 0x4c, 0x4b], mime: 'audio/silk' },
    { bytes: [0x25, 0x50, 0x44, 0x46], mime: 'application/pdf' },
    { bytes: [0x50, 0x4b, 0x03, 0x04], mime: 'application/zip' },
];

const EXTENSIONS: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    wav: 'audio/wav',
    amr: 'audio/amr',
    silk: 'audio/silk',
    slk: 'audio/silk',
    txt: 'text/plain',
    json: 'application/json',
    pdf: 'application/pdf',
    zip: 'application/zip',
};

export function sniffMime(bytes: Uint8Array, fileName = ''): string {
    for (const magic of MAGIC) {
        const offset = magic.offset ?? 0;

        if (offset + magic.bytes.length > bytes.length) {
            continue;
        }

        if (magic.bytes.every((byte, index) => bytes[offset + index] === byte)) {
            // RIFF is a container: WebP is checked first, everything else here is WAV.
            if (magic.mime === 'application/riff') {
                return bytes[8] === 0x57 && bytes[9] === 0x41
                    ? 'audio/wav'
                    : 'application/octet-stream';
            }

            return magic.mime;
        }
    }

    const extension = path.extname(fileName).slice(1).toLowerCase();
    return EXTENSIONS[extension] ?? 'application/octet-stream';
}

/**
 * Content-addressed media files under `<home>/data/mock/media/<id>`. Records
 * live in the world; this class only moves bytes. Addressing by content makes
 * re-uploads idempotent and lets the bot re-send a mock URL without a copy.
 */
export class MockMediaStore {
    /** Absolute base bots use, e.g. `http://127.0.0.1:5099`. Reset once the listener port is known. */
    publicBase: string;

    constructor(
        readonly directory: string,
        publicBase: string,
    ) {
        this.publicBase = publicBase;
    }

    async save(
        bytes: Uint8Array,
        options: { fileName: string; mime?: string },
    ): Promise<MockMediaRecord> {
        if (bytes.byteLength === 0) {
            throw new MockValidationError('媒体内容为空');
        }

        if (bytes.byteLength > MOCK_MEDIA_MAX_BYTES) {
            throw new MockValidationError(`媒体过大（上限 ${MOCK_MEDIA_MAX_BYTES} 字节）`);
        }

        const id = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
        const target = this.filePath(id);

        if (!existsSync(target)) {
            mkdirSync(this.directory, { recursive: true });
            const temporary = `${target}.tmp-${process.pid}`;
            writeFileSync(temporary, bytes);
            renameSync(temporary, target);
        }

        return {
            id,
            fileName: options.fileName || `media${path.extname(options.fileName)}`,
            mime: options.mime ?? sniffMime(bytes, options.fileName),
            size: bytes.byteLength,
            createdAt: Math.floor(Date.now() / 1000),
        };
    }

    filePath(id: string): string {
        if (!isMediaId(id)) {
            throw new MockValidationError(`无效的媒体 id：${id}`);
        }

        return path.join(this.directory, id);
    }

    /** Raw bytes; `undefined` when the file is gone. MIME and name come from the world record. */
    read(id: string): Buffer | undefined {
        try {
            return readFileSync(this.filePath(id));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                return undefined;
            }

            throw error;
        }
    }

    /** Loads a bot-supplied media source (`base64://`, `data:`, `file://`, path, http(s)). */
    async importSource(source: string, hint: { fileName?: string } = {}): Promise<MockMediaRecord> {
        if (!source.trim()) {
            throw new MockValidationError('媒体源为空');
        }

        let loaded: { bytes: Uint8Array; fileName: string };

        try {
            loaded = await loadBinarySource(source, '媒体', MOCK_MEDIA_MAX_BYTES);
        } catch (error) {
            throw new MockValidationError(
                `无法读取媒体源（${describeSource(source)}）：${errorText(error)}`,
            );
        }

        const fileName = loaded.fileName || hint.fileName || '';
        return this.save(loaded.bytes, { fileName });
    }

    /** Absolute URL for bots. */
    publicUrl(id: string): string {
        return `${this.publicBase.replace(/\/+$/, '')}${mediaWebPath(id)}`;
    }
}

/** A short, payload-free description of a media source for logs and the UI. */
export function describeSource(source: string): string {
    if (/^base64:\/\//i.test(source)) {
        return `base64://…（${source.length} 字符）`;
    }

    const comma = /^data:/i.test(source) ? source.indexOf(',') : -1;

    if (comma > 0) {
        return `${source.slice(0, comma + 1)}…（${source.length} 字符）`;
    }

    return source.length > 96 ? `${source.slice(0, 96)}…` : source;
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function requireMediaRecord(
    record: MockMediaRecord | undefined,
    id: string,
): MockMediaRecord {
    if (!record) {
        throw new MockNotFoundError(`mock 世界中不存在媒体 ${id}`);
    }

    return record;
}
