import { createLogger } from '@snowluma/common/logger';
import { access, copyFile } from 'node:fs/promises';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorMessage } from '../errors';
import { MockWorld } from './world';

const log = createLogger('Mock.World');

export const WORLD_FILE = 'world.json';

export function mockDataDir(home: string): string {
    return path.join(home, 'data', 'mock');
}

export function worldFile(home: string): string {
    return path.join(mockDataDir(home), WORLD_FILE);
}

export function mediaDir(home: string): string {
    return path.join(mockDataDir(home), 'media');
}

export function backupDir(home: string): string {
    return path.join(mockDataDir(home), 'backups');
}

/**
 * Debounced JSON persistence for the world. Mutations call {@link schedule};
 * the write happens once the burst settles (or immediately on {@link flush}).
 * Writes are atomic (temp file + rename). A failed write keeps the document
 * pending so the shutdown flush retries it and reports the failure.
 */
export class MockWorldStore {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private pending: MockWorld | null = null;
    /** Serializes writes; never rejects so one failure cannot block the next. */
    private writing: Promise<void> = Promise.resolve();
    private readonly debounceMs: number;
    private readonly backupDirectory: string;

    constructor(
        readonly file: string,
        options: { debounceMs?: number; backupDirectory: string },
    ) {
        this.debounceMs = options.debounceMs ?? 300;
        this.backupDirectory = options.backupDirectory;
    }

    /** The persisted world, or undefined when this home has never been used. */
    load(): MockWorld | undefined {
        let text: string;

        try {
            text = readFileSync(this.file, 'utf8');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                return undefined;
            }

            throw error;
        }

        return MockWorld.fromData(JSON.parse(text) as unknown);
    }

    /** Persist soon. Safe to call for every mutation. */
    schedule(world: MockWorld): void {
        this.pending = world;

        if (this.timer) {
            return;
        }

        this.timer = setTimeout(() => {
            this.timer = null;
            void this.flush().catch((error) => {
                log.warn(
                    'world persist failed (will retry on next change): %s',
                    errorMessage(error),
                );
            });
        }, this.debounceMs);
        this.timer.unref?.();
    }

    /** Write now when something is pending. Rejects if the write fails. */
    flush(): Promise<void> {
        this.clearTimer();
        const world = this.pending;

        if (!world) {
            return this.writing;
        }

        this.pending = null;
        const attempt = this.writing.then(() => this.write(world));
        this.writing = attempt.then(
            () => undefined,
            (error: unknown) => {
                this.pending = world;
                log.warn('world persist failed: %s', errorMessage(error));
            },
        );
        return attempt;
    }

    private clearTimer(): void {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }

    private write(world: MockWorld): void {
        const temporary = `${this.file}.tmp-${process.pid}`;
        mkdirSync(path.dirname(this.file), { recursive: true });

        try {
            writeFileSync(temporary, `${JSON.stringify(world.data, null, 2)}\n`, 'utf8');
            renameSync(temporary, this.file);
        } catch (error) {
            rmSync(temporary, { force: true });
            throw error;
        }
    }

    /** Copies the current file aside before a destructive reset or import. */
    async backup(label: string): Promise<void> {
        try {
            await access(this.file);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                return;
            }

            throw error;
        }

        const target = path.join(this.backupDirectory, `${WORLD_FILE}.${label}`);
        mkdirSync(this.backupDirectory, { recursive: true });
        await copyFile(this.file, target);
    }

    /** Drops the pending timer without writing. Shutdown uses {@link flush}. */
    dispose(): void {
        this.clearTimer();
    }
}
