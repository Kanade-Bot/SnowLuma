import { useMemo, useSyncExternalStore } from 'react';
import { useApi } from '@/lib/api';
import type { StreamStatus } from '@/lib/api/types';
import { elementLabel } from '@/lib/api/mock-element';
import type {
    MockConversation,
    MockEntry,
    MockFaultRule,
    MockStatus,
    MockStreamFrame,
    MockWorld,
} from '@/lib/api/mock-types';

/**
 * Client-side mirror of the mock runtime: the contact snapshot, the
 * conversation list, loaded message pages, fault rules and the SSE feed that
 * keeps them current. Frames carry the increment; anything a frame cannot
 * express ("contacts changed") triggers a refetch, coalesced per tick.
 */

export interface MockDataSnapshot {
    statusInfo: MockStatus | null;
    world: MockWorld | null;
    conversations: MockConversation[];
    faults: MockFaultRule[];
    /** Entries per loaded conversation, ascending. */
    entries: ReadonlyMap<string, readonly MockEntry[]>;
    hasMore: ReadonlySet<string>;
    loading: ReadonlySet<string>;
    loadErrors: ReadonlyMap<string, string>;
    streamStatus: StreamStatus;
    /** Last error from a snapshot fetch; the data shown may be stale. */
    error: string | null;
    version: number | null;
}

type Listener = () => void;

type Refresh = { world?: boolean; conversations?: boolean; status?: boolean; read?: string };

const REFRESH_DEBOUNCE_MS = 120;
const PAGE_SIZE = 50;

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function upsertEntry(list: readonly MockEntry[], entry: MockEntry): readonly MockEntry[] {
    const index = list.findIndex((existing) => existing.id === entry.id);

    if (index < 0) {
        const insertAt = list.findIndex((existing) => existing.n > entry.n);

        if (insertAt < 0) {
            return [...list, entry];
        }

        return [...list.slice(0, insertAt), entry, ...list.slice(insertAt)];
    }

    const next = [...list];
    next[index] = { ...list[index]!, ...entry } as MockEntry;
    return next;
}

export interface MockStore {
    subscribe(listener: Listener): () => void;
    getSnapshot(): MockDataSnapshot;
    /** Opens the stream and loads every snapshot; idempotent. Returns the disposer. */
    start(): () => void;
    refreshAll(): Promise<void>;
    refreshWorld(): Promise<void>;
    refreshConversations(): Promise<void>;
    /** Loads the newest page of a conversation and marks it read. */
    openConversation(key: string): Promise<void>;
    loadOlder(key: string): Promise<void>;
}

export function createMockStore(api: ReturnType<typeof useApi>): MockStore {
    let snapshot: MockDataSnapshot = {
        statusInfo: null,
        world: null,
        conversations: [],
        faults: [],
        entries: new Map(),
        hasMore: new Set(),
        loading: new Set(),
        loadErrors: new Map(),
        streamStatus: 'closed',
        error: null,
        version: null,
    };
    const listeners = new Set<Listener>();
    let disposeStream: (() => void) | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingRefresh: Refresh = {};
    // The conversation the chat page shows right now; its incoming messages are read.
    let activeKey: string | null = null;
    let disposed = false;

    const emit = (): void => {
        for (const listener of [...listeners]) {
            listener();
        }
    };

    const update = (patch: Partial<MockDataSnapshot>): void => {
        snapshot = { ...snapshot, ...patch };
        emit();
    };

    const withEntry = (
        key: string,
        change: (list: readonly MockEntry[]) => readonly MockEntry[],
    ): void => {
        if (!snapshot.entries.has(key)) {
            return;
        }

        const next = new Map(snapshot.entries);
        next.set(key, change(next.get(key)!));
        update({ entries: next });
    };

    const schedule = (what: Refresh): void => {
        pendingRefresh = { ...pendingRefresh, ...what };

        if (refreshTimer) {
            return;
        }

        refreshTimer = setTimeout(() => {
            refreshTimer = null;
            const due = pendingRefresh;
            pendingRefresh = {};
            void runRefresh(due);
        }, REFRESH_DEBOUNCE_MS);
    };

    const runRefresh = async (what: Refresh): Promise<void> => {
        if (disposed) {
            return;
        }

        // The badge only clears once the server knows, so this goes before the list.
        if (what.read) {
            await api.mock.markRead(what.read).then(
                () => undefined,
                // Advisory only: a failed read marker leaves the badge on, nothing else.
                () => undefined,
            );
        }

        const tasks: Promise<void>[] = [];

        if (what.status) {
            tasks.push(
                api.mock.status().then(
                    (statusInfo) => update({ statusInfo }),
                    // Advisory only: the mode itself was settled by RuntimeModeProvider.
                    () => undefined,
                ),
            );
        }

        if (what.world) {
            tasks.push(
                api.mock.getWorld().then(
                    (world) => update({ world, error: null }),
                    (error: unknown) => update({ error: errorMessage(error) }),
                ),
            );
        }

        if (what.conversations) {
            tasks.push(
                api.mock.listConversations().then(
                    (result) => update({ conversations: result.conversations }),
                    (error: unknown) => update({ error: errorMessage(error) }),
                ),
            );
        }

        await Promise.all(tasks);
    };

    const reloadOpenConversations = async (): Promise<void> => {
        await Promise.all([...snapshot.entries.keys()].map((key) => loadPage(key, false)));
    };

    const loadPage = async (key: string, append: boolean): Promise<void> => {
        const oldest = append ? snapshot.entries.get(key)?.[0]?.n : undefined;
        update({ loading: new Set(snapshot.loading).add(key) });

        try {
            const page = await api.mock.listMessages(key, {
                ...(oldest !== undefined ? { before: oldest } : {}),
                limit: PAGE_SIZE,
            });
            const next = new Map(snapshot.entries);
            const existing = append ? (next.get(key) ?? []) : [];
            const merged = [...page.entries, ...existing].filter(
                (entry, index, all) => all.findIndex((other) => other.id === entry.id) === index,
            );
            next.set(key, merged);
            const hasMore = new Set(snapshot.hasMore);

            if (page.hasMore) {
                hasMore.add(key);
            } else {
                hasMore.delete(key);
            }

            const loading = new Set(snapshot.loading);
            loading.delete(key);
            const loadErrors = new Map(snapshot.loadErrors);
            loadErrors.delete(key);
            update({ entries: next, hasMore, loading, loadErrors });
        } catch (error) {
            const loading = new Set(snapshot.loading);
            loading.delete(key);
            const loadErrors = new Map(snapshot.loadErrors);
            loadErrors.set(key, errorMessage(error));
            update({ loading, loadErrors });
        }
    };

    // Fault rules live in memory only: a fresh list is the one way to recover
    // the frames missed while the stream was down.
    const refreshFaults = (): Promise<void> =>
        api.mock.listFaults().then(
            (result) => update({ faults: result.rules }),
            (error: unknown) => update({ error: errorMessage(error) }),
        );

    const handleFrame = (frame: MockStreamFrame): void => {
        if (disposed) {
            return;
        }

        switch (frame.kind) {
            case 'hello':
                update({ version: frame.version });

                if (snapshot.statusInfo) {
                    schedule({ status: true, conversations: true, world: true });
                    void Promise.all([reloadOpenConversations(), refreshFaults()]);
                } else {
                    void refreshAll();
                }

                return;
            case 'dropped':
                schedule({ world: true, conversations: true, status: true });
                void reloadOpenConversations();
                return;
            case 'message':
                withEntry(frame.conversationKey, (list) => upsertEntry(list, frame.entry));
                schedule({
                    conversations: true,
                    // Whatever arrives in the open conversation has been seen.
                    ...(frame.conversationKey === activeKey ? { read: activeKey } : {}),
                });
                return;
            case 'message_updated':
                withEntry(frame.conversationKey, (list) => upsertEntry(list, frame.entry));
                schedule({ conversations: true });
                return;
            case 'world':
                if (frame.online !== snapshot.world?.online) {
                    schedule({ status: true });
                }

                if (frame.subject === 'reset') {
                    // Pages belong to the old world; reload the ones still open.
                    const openKeys = [...snapshot.entries.keys()];
                    update({ entries: new Map(), hasMore: new Set() });
                    void Promise.all(openKeys.map((key) => loadPage(key, false)));
                } else if (frame.subject === 'conversation' && frame.conversationKey) {
                    // Cleared: the conversation stays open, now empty.
                    withEntry(frame.conversationKey, () => []);
                    const hasMore = new Set(snapshot.hasMore);
                    hasMore.delete(frame.conversationKey);
                    update({ hasMore });
                }

                schedule({ world: true, conversations: true });
                return;
            case 'request':
                schedule({ world: true });
                return;
            case 'fault':
                update({ faults: frame.rules });
                return;
        }
    };

    const refreshAll = async (): Promise<void> => {
        await Promise.all([
            runRefresh({ status: true, world: true, conversations: true }),
            refreshFaults(),
        ]);
    };

    return {
        subscribe(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        getSnapshot() {
            return snapshot;
        },
        start() {
            if (disposeStream) {
                return () => undefined;
            }

            // Effects may re-run (StrictMode) on the same store: come back alive.
            disposed = false;
            update({ streamStatus: 'reconnecting' });
            disposeStream = api.mock.stream(
                (frame) => handleFrame(frame),
                (streamStatus) => update({ streamStatus }),
            );

            return () => {
                disposed = true;

                if (refreshTimer) {
                    clearTimeout(refreshTimer);
                }

                disposeStream?.();
                disposeStream = null;
            };
        },
        refreshAll,
        refreshWorld: () => runRefresh({ world: true }),
        refreshConversations: () => runRefresh({ conversations: true }),
        async openConversation(key) {
            activeKey = key;

            if (!snapshot.entries.has(key)) {
                update({ entries: new Map(snapshot.entries).set(key, []) });
            }

            await Promise.all([
                loadPage(key, false),
                runRefresh({ conversations: true, read: key }),
            ]);
        },
        async loadOlder(key) {
            if (snapshot.loading.has(key) || !snapshot.hasMore.has(key)) {
                return;
            }

            await loadPage(key, true);
        },
    };
}

/** One store per mounted mock workspace, shared by its pages. */
export function useMockStore(): MockStore {
    const api = useApi();
    return useMemo(() => createMockStore(api), [api]);
}

export function useMockData(store: MockStore): MockDataSnapshot {
    return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useMockEntryPreview(entry: MockEntry | undefined): string {
    if (!entry) {
        return '';
    }

    if (entry.kind === 'system') {
        return entry.text;
    }

    if (entry.recalled) {
        return '（已撤回）';
    }

    return entry.elements
        .map((element) =>
            element.type === 'text' ? String(element.text ?? '') : elementLabel(element),
        )
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
}

export { PAGE_SIZE as MOCK_PAGE_SIZE };
