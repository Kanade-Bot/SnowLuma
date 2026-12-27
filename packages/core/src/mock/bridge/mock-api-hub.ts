import { CollectionApi } from '../../bridge/apis/collection';
import { ContactsApi } from '../../bridge/apis/contacts';
import { ExtrasApi } from '../../bridge/apis/extras';
import { FlashTransferApi } from '../../bridge/apis/flash-transfer';
import { ForwardApi } from '../../bridge/apis/forward';
import { FriendApi } from '../../bridge/apis/friend';
import { GroupAdminApi } from '../../bridge/apis/group-admin';
import { GroupAlbumApi } from '../../bridge/apis/group-album';
import { GroupFileApi } from '../../bridge/apis/group-file';
import type { ApiHub } from '../../bridge/apis/index';
import { InteractionApi } from '../../bridge/apis/interaction';
import { MessageApi } from '../../bridge/apis/message';
import { MiscApi } from '../../bridge/apis/misc';
import { ProfileApi } from '../../bridge/apis/profile';
import { QzoneApi } from '../../bridge/apis/qzone';
import { SystemFaceApi } from '../../bridge/apis/system-face';
import { WebApi } from '../../bridge/apis/web';
import type { BridgeEventBus } from '@snowluma/protocol/event-bus';
import { MockUnsupportedError } from '../errors';
import { conversationOfCall, type MockFaultEngine, type MockFaultTarget } from '../faults';
import type { MockMediaStore } from '../media/store';
import type { MockWorld } from '../world/world';
import { mockContactsApi } from './api-contacts';
import { mockFriendApi } from './api-friend';
import { mockGroupAdminApi } from './api-group-admin';
import { mockInteractionApi } from './api-interaction';
import { mockMessageApi } from './api-message';
import { mockProfileApi } from './api-profile';

/** What the mock Api implementations need from their bridge. */
export interface MockApiHost {
    readonly world: MockWorld;
    readonly events: BridgeEventBus;
    readonly faults: MockFaultEngine;
    readonly media: MockMediaStore;
    nextMessageRandom(): number;
    nextClientSequence(): number;
}

/**
 * Wraps a real Api instance with the mock's implementations as own
 * properties. Everything else — the real protocol code — becomes a function
 * that throws `MockUnsupportedError` when called, so an unimplemented path
 * surfaces as a failed OneBot action instead of an empty, "successful" result.
 * Non-function properties (`contacts.groupInvites`, caches) pass through.
 */
function mockArea<T extends object>(
    host: MockApiHost,
    area: string,
    real: T,
    overrides: object,
): T {
    Object.assign(real, overrides);

    return new Proxy(real, {
        get(target, property, receiver) {
            const value = Reflect.get(target, property, receiver);

            if (typeof value !== 'function' || typeof property !== 'string') {
                return value;
            }

            const method = `${area}.${property}`;

            if (!Object.hasOwn(target, property)) {
                return unsupported(method);
            }

            const implementation = value as (...args: unknown[]) => unknown;

            return (...args: unknown[]) => {
                const target = { method, conversation: conversationOfCall(method, args) };

                // Without an armed rule the call is a plain pass-through, so
                // synchronous methods (and synchronous throws) stay that way.
                return host.faults.hasMatch(target)
                    ? call(host, real, target, args, implementation)
                    : implementation.apply(real, args);
            };
        },
    });
}

function unsupported(method: string): () => never {
    return () => {
        throw new MockUnsupportedError(`apis.${method}`);
    };
}

async function call(
    host: MockApiHost,
    self: unknown,
    target: MockFaultTarget,
    args: unknown[],
    implementation: (...args: unknown[]) => unknown,
): Promise<unknown> {
    await host.faults.apply(target);
    return implementation.apply(self, args);
}

/**
 * Builds the hub. Every area constructs its real class so the nominal types
 * hold; the constructors do no I/O, and nothing but an overridden method
 * ever runs.
 */
export function createMockApiHub(host: MockApiHost): ApiHub {
    // Constructors only capture the context; no method on it is called here.
    const ctx = host as unknown as ConstructorParameters<typeof MessageApi>[0];

    return {
        collection: mockArea(host, 'collection', new CollectionApi(ctx), {}),
        message: mockArea(host, 'message', new MessageApi(ctx), mockMessageApi(host)),
        contacts: mockArea(host, 'contacts', new ContactsApi(ctx), mockContactsApi(host)),
        groupAdmin: mockArea(host, 'groupAdmin', new GroupAdminApi(ctx), mockGroupAdminApi(host)),
        groupFile: mockArea(host, 'groupFile', new GroupFileApi(ctx), {}),
        groupAlbum: mockArea(host, 'groupAlbum', new GroupAlbumApi(ctx), {}),
        qzone: mockArea(host, 'qzone', new QzoneApi(ctx), {}),
        interaction: mockArea(
            host,
            'interaction',
            new InteractionApi(ctx),
            mockInteractionApi(host),
        ),
        friend: mockArea(host, 'friend', new FriendApi(ctx), mockFriendApi(host)),
        profile: mockArea(host, 'profile', new ProfileApi(ctx), mockProfileApi(host)),
        flashTransfer: mockArea(host, 'flashTransfer', new FlashTransferApi(ctx), {}),
        forward: mockArea(host, 'forward', new ForwardApi(ctx), {}),
        misc: mockArea(host, 'misc', new MiscApi(ctx), {}),
        extras: mockArea(host, 'extras', new ExtrasApi(ctx), {}),
        web: mockArea(host, 'web', new WebApi(ctx), {}),
        systemFace: mockArea(host, 'systemFace', new SystemFaceApi(ctx), {}),
    };
}
