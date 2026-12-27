/**
 * Error vocabulary of the mock runtime. Every deliberate failure carries a
 * stable code so logs, the activity stream and tests can tell apart "the mock
 * does not implement this" (worth implementing later) from "the mock refused
 * this on purpose, like QQ would" (a behaviour a bot must handle).
 */
export type MockErrorCode =
    'MOCK_UNSUPPORTED' | 'MOCK_FAULT' | 'MOCK_INVALID' | 'MOCK_NOT_FOUND' | 'MOCK_FORBIDDEN';

export class MockError extends Error {
    constructor(
        readonly code: MockErrorCode,
        message: string,
    ) {
        super(message);
        this.name = 'MockError';
    }
}

/** A protocol capability the mock does not implement. Never silently degrade. */
export class MockUnsupportedError extends MockError {
    /** The capability, e.g. `apis.qzone.getFeeds`. */
    readonly capability: string;

    constructor(capability: string, detail?: string) {
        super(
            'MOCK_UNSUPPORTED',
            `[MOCK_UNSUPPORTED] mock 不支持 ${capability}${detail ? `：${detail}` : ''}`,
        );
        this.name = 'MockUnsupportedError';
        this.capability = capability;
    }
}

/** Raised by an injected fault rule (see faults.ts). */
export class MockFaultError extends MockError {
    readonly ruleId: string;

    constructor(ruleId: string, message: string) {
        super('MOCK_FAULT', `[MOCK_FAULT:${ruleId}] ${message}`);
        this.name = 'MockFaultError';
        this.ruleId = ruleId;
    }
}

/** Malformed input from the tester or from a bot action. */
export class MockValidationError extends MockError {
    constructor(message: string) {
        super('MOCK_INVALID', message);
        this.name = 'MockValidationError';
    }
}

/** A referenced object does not exist in the mock world. */
export class MockNotFoundError extends MockError {
    constructor(message: string) {
        super('MOCK_NOT_FOUND', message);
        this.name = 'MockNotFoundError';
    }
}

/** The bot lacks the group role required for a management action. */
export class MockPermissionError extends MockError {
    constructor(message: string) {
        super('MOCK_FORBIDDEN', message);
        this.name = 'MockPermissionError';
    }
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
