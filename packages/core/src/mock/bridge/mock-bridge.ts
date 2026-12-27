import { randomInt } from 'node:crypto';
import type { SendPacketResult } from '@snowluma/common/packet-sender';
import type { UploadedFileMeta } from '@snowluma/protocol/bridge-context';
import { BridgeEventBus } from '@snowluma/protocol/event-bus';
import type { OnlineDeviceInfo } from '@snowluma/protocol/events';
import { IdentityService } from '@snowluma/protocol/identity-service';
import type { ApiHub } from '../../bridge/apis';
import type { BridgeInterface, RosterWarmupResult } from '../../bridge/bridge-interface';
import { MockUnsupportedError } from '../errors';
import type { MockFaultEngine } from '../faults';
import type { MockMediaStore } from '../media/store';
import { syncIdentity, uidForUin } from '../world/identity-sync';
import type { MockWorld } from '../world/world';
import { createMockApiHub, type MockApiHost } from './mock-api-hub';

/** The fake QQ process the bot is "signed in" on. No real PID exists. */
export const MOCK_PID = 4242;
const UPLOADED_FILE_CACHE_MAX = 1024;

const MOCK_ONLINE_CLIENTS: readonly Readonly<OnlineDeviceInfo>[] = Object.freeze([
    Object.freeze({
        appId: 1600001604,
        instanceId: 1,
        clientType: 1,
        platform: 10,
        deviceName: 'SnowLuma Mock',
        deviceKind: 'computer',
    }),
]);

/**
 * The `BridgeInterface` the OneBot layer binds to in mock mode. Everything
 * the real `Bridge` learns from QQ packets is pushed in from the world
 * instead; anything that would need the QQ protocol fails with
 * `MockUnsupportedError` rather than silently doing nothing.
 */
export class MockBridge implements BridgeInterface, MockApiHost {
    readonly identity: IdentityService;
    readonly events = new BridgeEventBus();
    readonly apis: ApiHub;
    private readonly uploadedFiles = new Map<string, UploadedFileMeta>();
    private messageRandom: number;
    private clientSequence: number;
    private disposePromise: Promise<void> | null = null;
    private readonly unsubscribeWorld: () => void;

    constructor(
        readonly world: MockWorld,
        readonly faults: MockFaultEngine,
        readonly media: MockMediaStore,
    ) {
        this.identity = IdentityService.memory(String(world.botUin));
        this.messageRandom = randomInt(1, 0xffffffff);
        this.clientSequence = 100000000 + (Date.now() % 1000000000);
        this.apis = createMockApiHub(this);
        this.identity.setFetcher({
            fetchProfile: (uin) => this.apis.contacts.fetchUserProfile(uin),
            fetchProfileByUid: (uid) => this.apis.contacts.fetchUserProfileByUid(uid),
            fetchGroupMemberList: (groupId) => this.apis.contacts.fetchGroupMemberList(groupId),
        });
        syncIdentity(world, this.identity);
        // The identity cache is a projection of the world: every contact-level
        // change resyncs it wholesale, so it can never become a second truth.
        this.unsubscribeWorld = world.subscribe((change) => {
            if (
                change.type === 'contacts' ||
                change.type === 'requests' ||
                change.type === 'reset'
            ) {
                syncIdentity(world, this.identity);
            }
        });
    }

    /** No QQ process is attached; OneBot only reads this to register PIDs. */
    get activePid(): null {
        return null;
    }

    get receiveHealthy(): boolean {
        return true;
    }

    getOnlineClients(): readonly Readonly<OnlineDeviceInfo>[] | null {
        return MOCK_ONLINE_CLIENTS;
    }

    whenRosterWarmupSettled(): Promise<RosterWarmupResult> {
        return Promise.resolve({ friendsLoaded: true, groupsLoaded: true });
    }

    /** Raw QQ packets are exactly what the mock does not simulate. */
    sendRawPacket(
        serviceCmd: string,
        _body: Uint8Array,
        _timeoutMs?: number,
    ): Promise<SendPacketResult> {
        throw new MockUnsupportedError(
            `bridge.sendRawPacket(${serviceCmd})`,
            'mock 不模拟 QQ 底层协议',
        );
    }

    resolveUserUid(uin: number): Promise<string> {
        if (!Number.isSafeInteger(uin) || uin <= 0) {
            return Promise.reject(new Error(`invalid uin: ${String(uin)}`));
        }

        // Deterministic for every plausible uin, member or not: `at` and
        // private routing must not fail just because a user is not in the world.
        return Promise.resolve(uidForUin(uin));
    }

    /** Monotonic uint32 in [1, 0xFFFFFFFF], started from a random point. */
    nextMessageRandom(): number {
        this.messageRandom = (this.messageRandom % 0xffffffff) + 1;
        return this.messageRandom;
    }

    nextClientSequence(): number {
        this.clientSequence += 1;
        return this.clientSequence;
    }

    rememberUploadedFile(meta: UploadedFileMeta): void {
        if (this.uploadedFiles.size >= UPLOADED_FILE_CACHE_MAX) {
            const oldest = this.uploadedFiles.keys().next();

            if (!oldest.done) {
                this.uploadedFiles.delete(oldest.value);
            }
        }

        this.uploadedFiles.set(meta.fileId, meta);
    }

    recallUploadedFile(fileId: string): UploadedFileMeta | undefined {
        return this.uploadedFiles.get(fileId);
    }

    dispose(): Promise<void> {
        return (this.disposePromise ??= (async () => {
            this.unsubscribeWorld();

            try {
                await this.identity.close();
            } finally {
                this.uploadedFiles.clear();
                this.events.clear();
            }
        })());
    }
}
