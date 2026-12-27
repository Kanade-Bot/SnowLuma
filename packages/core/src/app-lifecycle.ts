import { closeLogger, createLogger } from '@snowluma/common/logger';
import type { HookManager } from '@snowluma/bridge';
import type { NotificationManager } from './notifications/manager';
import { initWebUI, type WebuiListener } from './webui/server';
import type { OneBotManager } from '@snowluma/onebot/manager';

const log = createLogger('App');

/** One stage of the ordered shutdown ladder. */
export interface ShutdownStep {
    /** Logged as `<label>: <error>` when the step throws; the exit code becomes 1. */
    label: string;
    run: () => void | Promise<void>;
}

export interface WebUIStartOptions {
    port: number;
    oneBotManager: OneBotManager;
    hookManager?: HookManager;
    notificationManager?: NotificationManager;
    listener: WebuiListener;
}

/**
 * Starts the WebUI if it can start. A failure is logged and reported as
 * `undefined` so the rest of the runtime keeps serving, as before.
 */
export async function startWebUI(
    options: WebUIStartOptions,
): Promise<{ port: number; stop: () => Promise<void> } | undefined> {
    try {
        return await initWebUI(
            options.port,
            options.oneBotManager,
            options.hookManager,
            options.notificationManager,
            options.listener,
        );
    } catch (err) {
        log.error('Failed to start WebUI: ', err);
        return undefined;
    }
}

/**
 * Installs the graceful-shutdown ladder: SIGINT (Ctrl-C) and SIGTERM
 * (Docker/systemd) run the steps in order, every failure is logged and
 * turns the exit code to 1, and the logger is flushed before exit. Returns
 * the trigger for in-process restarts.
 */
export function installShutdown(
    steps: readonly ShutdownStep[],
): (signal: string, requestedExitCode?: number) => Promise<void> {
    let shutdownStarted = false;

    const shutdown = async (signal: string, requestedExitCode = 0) => {
        if (shutdownStarted) {
            return;
        }

        shutdownStarted = true;
        log.warn(`Shutting down (${signal})...`);
        let exitCode = requestedExitCode;

        for (const step of steps) {
            try {
                await step.run();
            } catch (error) {
                exitCode = 1;
                log.error(
                    '%s: %s',
                    step.label,
                    error instanceof Error ? (error.stack ?? error.message) : String(error),
                );
            }
        }

        await closeLogger();
        process.exit(exitCode);
    };

    process.on('SIGINT', () => {
        void shutdown('SIGINT');
    });
    process.on('SIGTERM', () => {
        void shutdown('SIGTERM');
    });

    if (process.send) {
        process.on('message', (message) => {
            if (message === 'shutdown') {
                void shutdown('launcher');
            }
        });
        process.on('disconnect', () => {
            void shutdown('launcher disconnected');
        });
        process.send('ready');
    }

    return shutdown;
}
