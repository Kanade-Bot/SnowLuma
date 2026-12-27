import { createLogger } from '@snowluma/common/logger';
import type { MessageElement, QQEventVariant } from '@snowluma/protocol/events';
import { MockBridge } from './bridge/mock-bridge';
import { MockBridgeManager } from './bridge/mock-bridge-manager';
import type { MockConversationDto, MockEntryDto, MockMediaDto, MockStreamFrame } from './dto';
import { MockValidationError } from './errors';
import { MockFaultEngine, type MockFaultEvent } from './faults';
import { mediaReference, mediaWebPath, MockMediaStore } from './media/store';
import { toConversationDto, toEntryDto, toRequestDto } from './serialize';
import { nowSeconds } from './world/guards';
import { backupDir, mediaDir, MockWorldStore, worldFile } from './world/persist';
import { createSeedData } from './world/seed';
import type { MockConversationEntry } from './world/types';
import { parseWorldData } from './world/validate';
import { MockWorld, type MockChangeEvent } from './world/world';

const log = createLogger('Mock');

/** Above this a stream frame carries a stub instead of the elements; the page refetches. */
const FRAME_CHARACTER_LIMIT = 400_000;
const STUB_ELEMENTS: MessageElement[] = [
    { type: 'text', text: '[消息体过大，实时流中已截断，请重新拉取该消息]' },
];

export interface MockRuntimeOptions {
    /** Absolute directory holding `config/`, `data/` and `logs/` in mock mode. */
    home: string;
    /** Absolute base URL bots fetch media from, e.g. `http://127.0.0.1:5099`. */
    mediaBase: string;
    /** Seed bot account, used only while the home has no persisted world. */
    botUin?: number;
}

/**
 * Owns everything mock mode runs: the world, the bridge session, fault
 * rules, media, persistence and the SSE feed. One direction of truth — the
 * world changes, and everything else (identity projection, disk, stream)
 * follows from {@link MockChangeEvent}.
 */
export class MockRuntime {
    readonly world: MockWorld;
    readonly faults = new MockFaultEngine();
    readonly media: MockMediaStore;
    readonly store: MockWorldStore;
    readonly sessions: MockBridgeManager;
    readonly mediaBase: string;

    private readonly listeners = new Set<(frame: MockStreamFrame) => void>();
    /** Newest entry a tester has seen per conversation; unread = entries after it. */
    private readonly readCursors = new Map<string, number>();
    private readonly offs: Array<() => void> = [];
    private disposePromise: Promise<void> | null = null;

    private constructor(world: MockWorld, options: MockRuntimeOptions) {
        this.world = world;
        this.mediaBase = options.mediaBase.replace(/\/+$/, '');
        this.media = new MockMediaStore(mediaDir(options.home), this.mediaBase);
        this.store = new MockWorldStore(worldFile(options.home), {
            backupDirectory: backupDir(options.home),
        });
        this.sessions = new MockBridgeManager(() => new MockBridge(world, this.faults, this.media));
    }

    /** Loads the persisted world, seeding it on first use, and signs the bot in. */
    static create(options: MockRuntimeOptions): MockRuntime {
        const store = new MockWorldStore(worldFile(options.home), {
            backupDirectory: backupDir(options.home),
        });
        const world = store.load() ?? MockWorld.seed({ botUin: options.botUin });
        const runtime = new MockRuntime(world, options);

        // Build the bridge (and its identity projection) now; `started` is
        // replayed to whoever subscribes later, so binding order is free.
        runtime.sessions.startSession();
        runtime.start();
        log.info(
            'mock runtime ready: home=%s bot=%d users=%d groups=%d messages=%d',
            options.home,
            world.botUin,
            world.users.length,
            world.groups.length,
            world.messages.length,
        );
        return runtime;
    }

    /** The bridge OneBot is bound to. Exists from `create()` on. */
    get bridge(): MockBridge {
        const bridge = this.sessions.current;

        if (!bridge) {
            throw new Error('mock bridge has not been created');
        }

        return bridge;
    }

    /** Whether a OneBot instance is currently bound to the mock bridge. */
    get online(): boolean {
        return this.sessions.isOnline;
    }

    private start(): void {
        this.offs.push(this.world.subscribe(this.onWorldChange));
        this.offs.push(this.faults.subscribe(this.onFaultEvent));
    }

    private onWorldChange = (change: MockChangeEvent): void => {
        const { world } = this;

        this.store.schedule(world);

        switch (change.type) {
            case 'message':
            case 'message_updated': {
                const entry = world.entry(change.entryId!);

                if (entry) {
                    this.push({
                        kind: change.type,
                        version: change.version,
                        conversationKey: change.conversationKey!,
                        entry: fitFrame(toEntryDto(world, this.media, entry)),
                    });
                }

                break;
            }

            case 'conversation_cleared':
                this.readCursors.delete(change.conversationKey!);
                this.push({
                    kind: 'world',
                    version: change.version,
                    subject: 'conversation',
                    conversationKey: change.conversationKey,
                    online: this.online,
                });
                break;
            case 'requests':
                this.push({
                    kind: 'request',
                    version: change.version,
                    requests: world.requests.map((request) => toRequestDto(world, request)),
                });
                break;
            case 'media':
                this.push({
                    kind: 'world',
                    version: change.version,
                    subject: 'media',
                    online: this.online,
                });
                break;
            case 'reset':
                this.readCursors.clear();
                this.push({
                    kind: 'world',
                    version: change.version,
                    subject: 'reset',
                    online: this.online,
                });
                break;
            case 'contacts':
                this.push({
                    kind: 'world',
                    version: change.version,
                    subject: 'contacts',
                    online: this.online,
                });
                break;
        }
    };

    private onFaultEvent = (event: MockFaultEvent): void => {
        this.push({
            kind: 'fault',
            version: this.world.version,
            event: event.kind,
            rules: event.rules,
            ...(event.kind === 'fired' ? { ruleId: event.ruleId } : {}),
        });
    };

    private push(frame: MockStreamFrame): void {
        for (const listener of [...this.listeners]) {
            try {
                listener(frame);
            } catch (error) {
                log.warn(
                    'stream listener failed: %s',
                    error instanceof Error ? error.message : String(error),
                );
            }
        }
    }

    // ── Stream ───────────────────────────────────────────────────────────────

    /** Registers a frame sink; it receives `hello` at once. Returns the unsubscribe. */
    subscribeFrames(listener: (frame: MockStreamFrame) => void): () => void {
        this.listeners.add(listener);
        listener({
            kind: 'hello',
            version: this.world.version,
            botUin: this.world.botUin,
            online: this.online,
        });

        return () => {
            this.listeners.delete(listener);
        };
    }

    // ── Conversations and read state ─────────────────────────────────────────

    conversations(): MockConversationDto[] {
        return this.world
            .conversations()
            .map((info) =>
                toConversationDto(
                    this.world,
                    this.media,
                    info.ref,
                    info,
                    this.unreadCount(info.key),
                ),
            );
    }

    unreadCount(key: string): number {
        const cursor = this.readCursors.get(key) ?? 0;
        return this.world.conversationEntries(key).filter((entry) => entry.n > cursor).length;
    }

    /** Marks everything currently in the conversation as seen by the tester. */
    markRead(key: string): void {
        const entries = this.world.conversationEntries(key);
        this.readCursors.set(key, entries[entries.length - 1]?.n ?? 0);
    }

    entries(key: string, beforeN?: number, limit?: number) {
        const slice = this.world.sliceConversation(key, beforeN, limit);
        return {
            entries: slice.entries.map((entry: MockConversationEntry) =>
                toEntryDto(this.world, this.media, entry),
            ),
            hasMore: slice.hasMore,
        };
    }

    // ── Session control ──────────────────────────────────────────────────────

    /** The forced-logout push (`bot_offline`); OneBot keeps serving. */
    async botOffline(tag: string, message: string): Promise<void> {
        await this.bridge.events.emit({
            kind: 'bot_offline',
            time: nowSeconds(),
            selfUin: this.world.botUin,
            tag,
            message,
        });
    }

    /** Drops or restores the OneBot session the way a vanished QQ process would. */
    setOnline(online: boolean): boolean {
        if (online === this.online) {
            return false;
        }

        if (online) {
            this.sessions.startSession();
        } else {
            this.sessions.closeSession();
        }

        this.push({
            kind: 'world',
            version: this.world.version,
            subject: 'contacts',
            online: this.online,
        });
        return true;
    }

    /** Emits a QQ event; with no session bound there are simply no subscribers. */
    async emit(event: QQEventVariant): Promise<void> {
        await this.bridge.events.emit(event);
    }

    // ── Media ────────────────────────────────────────────────────────────────

    async uploadMedia(
        bytes: Uint8Array,
        meta: { fileName: string; mime?: string },
    ): Promise<MockMediaDto> {
        const record = await this.media.save(bytes, meta);

        if (!this.world.mediaRecord(record.id)) {
            this.world.addMedia(record);
        }

        return {
            id: record.id,
            fileName: record.fileName,
            mime: record.mime,
            size: record.size,
            url: mediaWebPath(record.id),
            source: mediaReference(record.id),
        };
    }

    // ── Whole-world operations ───────────────────────────────────────────────

    /** Backs the current file up, then installs the default seed (or a custom world). */
    async reset(seed?: unknown): Promise<void> {
        const next =
            seed === undefined
                ? createSeedData({ botUin: this.world.botUin })
                : this.checkForeign(seed);
        await this.store.backup(`before-reset-${timestamp()}`);
        this.world.replace(next);
    }

    async import(data: unknown): Promise<void> {
        const next = this.checkForeign(data);
        await this.store.backup(`before-import-${timestamp()}`);
        this.world.replace(next);
    }

    /** The bridge is bound to one account; a document for another bot needs a restart. */
    private checkForeign(data: unknown): unknown {
        const parsed = parseWorldData(data);

        if (parsed.botUin !== this.world.botUin) {
            throw new MockValidationError(
                `导入数据的 bot QQ 号 ${parsed.botUin} 与当前运行的 ${this.world.botUin} 不一致；请先用 SNOWLUMA_MOCK_BOT_UIN 切换后重启`,
            );
        }

        return parsed;
    }

    async dispose(): Promise<void> {
        return (this.disposePromise ??= (async () => {
            for (const off of this.offs.splice(0)) {
                off();
            }

            this.listeners.clear();
            await this.store.flush();
            this.store.dispose();
            await this.sessions.dispose();
        })());
    }
}

/** A frame larger than the client's parser cap carries a stub the page can refetch instead. */
function fitFrame(entry: MockEntryDto): MockEntryDto {
    if (entry.kind !== 'message' || JSON.stringify(entry).length <= FRAME_CHARACTER_LIMIT) {
        return entry;
    }

    return { ...entry, elements: STUB_ELEMENTS, truncated: true };
}

function timestamp(): string {
    return new Date().toISOString().replace(/[:.]/g, '-');
}
