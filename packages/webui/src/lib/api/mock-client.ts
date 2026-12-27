import type { ApiClient, StreamStatus } from './types';
import type { MockStreamFrame } from './mock-types';

/** The transport surface the mock namespace needs from the HTTP client. */
export interface MockHttp {
    json<T>(
        method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
        url: string,
        body?: unknown,
    ): Promise<T>;
    stream<T>(
        path: string,
        onMessage: (data: T) => void,
        onStatus?: (status: StreamStatus) => void,
    ): () => void;
    upload<T>(
        url: string,
        form: FormData,
        options?: { onProgress?: (ratio: number) => void; signal?: AbortSignal },
    ): Promise<T>;
}

type MockClient = ApiClient['mock'];

const BASE = '/api/mock';

function groupPath(groupId: number): string {
    return `${BASE}/groups/${groupId}`;
}

/** Builds the `/api/mock/*` namespace on top of the shared transport. */
export function createMockClient(http: MockHttp): MockClient {
    const post = <T>(url: string, body?: unknown) => http.json<T>('POST', url, body);

    return {
        status: () => http.json('GET', `${BASE}/status`),
        getWorld: () => http.json('GET', `${BASE}/world`),
        exportWorld: () => http.json('GET', `${BASE}/world/export`),
        importWorld: (data) => post(`${BASE}/world/import`, data),
        resetWorld: (seed) => post(`${BASE}/world/reset`, seed === undefined ? {} : { seed }),
        listUsers: () => http.json('GET', `${BASE}/users`),
        addUser: (input) => post(`${BASE}/users`, input),
        updateUser: (uin, patch) => http.json('PATCH', `${BASE}/users/${uin}`, patch),
        removeUser: (uin) => http.json('DELETE', `${BASE}/users/${uin}`),
        generateUsers: (input) => post(`${BASE}/users/generate`, input),
        addFriend: (uin) => post(`${BASE}/friends/${uin}`),
        removeFriend: (uin) => http.json('DELETE', `${BASE}/friends/${uin}`),
        addGroup: (input) => post(`${BASE}/groups`, input),
        updateGroup: (groupId, patch) => http.json('PATCH', groupPath(groupId), patch),
        removeGroup: (groupId) => http.json('DELETE', groupPath(groupId)),
        addMember: (groupId, input) => post(`${groupPath(groupId)}/members`, input),
        updateMember: (groupId, uin, patch) =>
            http.json('PATCH', `${groupPath(groupId)}/members/${uin}`, patch),
        removeMember: (groupId, uin, options) => {
            const query = new URLSearchParams();

            if (options?.leaveType) {
                query.set('leaveType', options.leaveType);
            }

            if (options?.operatorUin !== undefined) {
                query.set('operatorUin', String(options.operatorUin));
            }

            const suffix = query.toString() ? `?${query}` : '';
            return http.json('DELETE', `${groupPath(groupId)}/members/${uin}${suffix}`);
        },
        listConversations: () => http.json('GET', `${BASE}/conversations`),
        markRead: (key) => post(`${BASE}/conversations/${encodeURIComponent(key)}/read`),
        listMessages: (key, options) => {
            const query = new URLSearchParams();

            if (options?.before !== undefined) {
                query.set('before', String(options.before));
            }

            if (options?.limit !== undefined) {
                query.set('limit', String(options.limit));
            }

            const suffix = query.toString() ? `?${query}` : '';
            return http.json(
                'GET',
                `${BASE}/conversations/${encodeURIComponent(key)}/messages${suffix}`,
            );
        },
        sendMessage: (key, input) =>
            post(`${BASE}/conversations/${encodeURIComponent(key)}/messages`, input),
        clearMessages: (key) =>
            http.json('DELETE', `${BASE}/conversations/${encodeURIComponent(key)}/messages`),
        recall: (id, operatorUin) =>
            post(
                `${BASE}/messages/${encodeURIComponent(id)}/recall`,
                operatorUin === undefined ? {} : { operatorUin },
            ),
        react: (id, input) => post(`${BASE}/messages/${encodeURIComponent(id)}/react`, input),
        setEssence: (id, input) =>
            post(`${BASE}/messages/${encodeURIComponent(id)}/essence`, input),
        poke: (input) => post(`${BASE}/events/poke`, input),
        inputStatus: (input) => post(`${BASE}/events/input-status`, input),
        profileLike: (input) => post(`${BASE}/events/profile-like`, input),
        botOffline: (input) => post(`${BASE}/events/bot-offline`, input ?? {}),
        setSession: (input) => post(`${BASE}/events/session`, input),
        createRequest: (input) => post(`${BASE}/requests`, input),
        resolveRequest: (flag, input) =>
            post(`${BASE}/requests/${encodeURIComponent(flag)}/resolve`, input),
        uploadMedia: async (file, options) => {
            const form = new FormData();
            form.set('file', file);
            return http.upload(`${BASE}/media`, form, options);
        },
        listFaults: () => http.json('GET', `${BASE}/faults`),
        upsertFault: (rule) => http.json('PUT', `${BASE}/faults`, rule),
        updateFault: (id, patch) =>
            http.json('PUT', `${BASE}/faults/${encodeURIComponent(id)}`, patch),
        removeFault: (id) => http.json('DELETE', `${BASE}/faults/${encodeURIComponent(id)}`),
        triggerFault: (id) => post(`${BASE}/faults/${encodeURIComponent(id)}/trigger`),
        resetFaults: () => post(`${BASE}/faults/reset`),
        stream: (onFrame, onStatus) =>
            http.stream<MockStreamFrame>('/api/mock/stream', onFrame, onStatus),
    };
}
