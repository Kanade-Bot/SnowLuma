import type { BridgeSessionListener, BridgeSessionSource } from '../../bridge/bridge-interface';
import { createLogger } from '@snowluma/common/logger';
import { MockBridge, MOCK_PID } from './mock-bridge';

const log = createLogger('Mock.Session');

/**
 * The `BridgeSessionSource` for mock mode. Unlike the real manager, where
 * sessions appear from QQ packets, the tester owns the lifecycle: the bot is
 * signed in explicitly and can be taken offline and back. Late subscribers
 * are told about a running session at once, so binding order never matters.
 */
export class MockBridgeManager implements BridgeSessionSource {
    private readonly subscriptions = new Set<{ listener: BridgeSessionListener }>();
    private session: MockBridge | null = null;
    private online = false;

    constructor(private readonly createBridge: () => MockBridge) {}

    get current(): MockBridge | null {
        return this.session;
    }

    get isOnline(): boolean {
        return this.online;
    }

    subscribeSessions(listener: BridgeSessionListener): () => void {
        const subscription = { listener };
        this.subscriptions.add(subscription);

        if (this.online && this.session) {
            listener.started?.(String(this.session.world.botUin), this.session);
        }

        return () => {
            this.subscriptions.delete(subscription);
        };
    }

    /** Signs the bot in (no-op while it is already online). Returns the live bridge. */
    startSession(): MockBridge {
        const bridge = (this.session ??= this.createBridge());

        if (this.online) {
            return bridge;
        }

        this.online = true;
        log.info('mock session started: UIN=%s', bridge.world.botUin);
        this.fire((listener) => listener.started?.(String(bridge.world.botUin), bridge));
        return bridge;
    }

    /** Takes the bot offline the way a vanished QQ process would. */
    closeSession(): boolean {
        if (!this.online || !this.session) {
            return false;
        }

        this.online = false;
        log.info('mock session closed: UIN=%s', this.session.world.botUin);
        this.fire((listener) =>
            listener.closed?.(String(this.session!.world.botUin), this.session!, MOCK_PID),
        );
        return true;
    }

    /** `bot_offline` (forced logout) keeps OneBot serving; this drops the session itself. */
    toggleSession(): boolean {
        return this.online ? (this.closeSession(), false) : (this.startSession(), true);
    }

    private fire(notify: (listener: BridgeSessionListener) => void): void {
        for (const { listener } of [...this.subscriptions]) {
            try {
                notify(listener);
            } catch (error) {
                log.warn(
                    'session listener threw: %s',
                    error instanceof Error ? error.message : String(error),
                );
            }
        }
    }

    async dispose(): Promise<void> {
        this.subscriptions.clear();
        this.online = false;
        await this.session?.dispose();
        this.session = null;
    }
}
