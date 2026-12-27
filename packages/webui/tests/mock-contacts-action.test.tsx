import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { useMockAction } from '../src/components/mock/contacts/use-mock-action';

const harness = vi.hoisted(() => ({
    api: { mock: { ping: vi.fn(async () => 'pong') } },
    runAction: vi.fn(),
    // One entry per probe render, holding the hook's handlers from that render.
    captured: [] as unknown[],
}));

vi.mock('@/lib/api', () => ({ useApi: () => harness.api }));
// Keep the real error vocabulary; only the provider-backed runner is replaced.
vi.mock('@/contexts/ActionFeedbackContext', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/contexts/ActionFeedbackContext')>();
    return { ...actual, useActionFeedback: () => ({ runAction: harness.runAction }) };
});

type Action = ReturnType<typeof useMockAction>;

function Probe() {
    harness.captured.push(useMockAction());
    return null;
}

/** Renders the probe and returns the hook's handlers as captured during that render. */
function mount(): Action {
    renderToStaticMarkup(<Probe />);
    return harness.captured.at(-1) as Action;
}

describe('useMockAction', () => {
    it('exposes the api and starts idle', () => {
        const action = mount();

        expect(action.api).toBe(harness.api);
        expect(action.busy).toBe(false);
        expect(action.error).toBeNull();
    });

    it('runs through the action feedback and resolves with the value', async () => {
        const action = mount();
        harness.runAction.mockImplementation(async (_options: unknown, run: () => unknown) =>
            run(),
        );

        const result = await action.run({ title: '正在 ping' }, async () => {
            const reply = await harness.api.mock.ping();
            return `${reply}!`;
        });

        expect(result).toEqual({ ok: true, value: 'pong!' });
        expect(harness.runAction).toHaveBeenCalledWith(
            { title: '正在 ping' },
            expect.any(Function),
        );
    });

    it('turns a rejection into an error result instead of throwing or looking like success', async () => {
        const action = mount();
        harness.runAction.mockImplementation(async (_options: unknown, run: () => unknown) =>
            run(),
        );

        const result = await action.run({ title: '会失败' }, async () => {
            await Promise.reject(new Error('服务器拒绝了'));
            return 'never';
        });

        expect(result).toEqual({ ok: false, error: '服务器拒绝了' });
    });

    it('uses the shared error wording for non-Error rejections and unknown failures', async () => {
        const action = mount();
        harness.runAction.mockImplementation(async (_options: unknown, run: () => unknown) =>
            run(),
        );

        const plain = await action.run({ title: 'x' }, () => Promise.reject('plain reason'));
        const blank = await action.run({ title: 'x' }, () => Promise.reject(new Error('   ')));

        expect(plain).toEqual({ ok: false, error: 'plain reason' });
        expect(blank).toEqual({ ok: false, error: '未知错误' });
    });
});
