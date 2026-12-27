import { getRuntimeIntegrity, HookManager } from '@snowluma/bridge';
import { configureFileTransport } from '@snowluma/common/log-file-transport';
import { closeLogger, createLogger } from '@snowluma/common/logger';
import {
    DEFAULT_LOG_MAX_TOTAL_MB,
    DEFAULT_LOG_PER_UIN,
    DEFAULT_LOG_RETAIN_DAYS,
    loadRuntimeConfig,
} from '@snowluma/common/runtime';
import { OneBotManager } from '@snowluma/onebot/manager';
import { migrateGlobalSettings } from '@snowluma/onebot/global-config';
import { cleanupInvalidPerUinConfigs } from '@snowluma/onebot/config';
import {
    isMessageStoreMigrationWorkerData,
    runMessageStoreMigrationWorker,
} from '@snowluma/onebot/message-store-migration-worker';
import { workerData } from 'node:worker_threads';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installShutdown, startWebUI } from './app-lifecycle';
import { BridgeManager } from './bridge/manager';
import { isMockModeEnabled, runMockMode } from './mock';
import { createNotificationManager } from './notifications/manager';
import { createStateWiring } from './webui/state-wiring';
import { bindSystemFaceCatalog } from './sys-face-catalog';
import { logRuntimeIntegrity } from './runtime-integrity-log';
import { RESTART_EXIT_CODE, runApplication } from './update/startup';

const log = createLogger('App');
const updateRoot =
    typeof __PACKAGED__ === 'undefined' ? undefined : path.dirname(fileURLToPath(import.meta.url));

function installProcessGuards(): void {
    // Last-resort process guards. This is a long-running daemon: a hooked QQ pipe
    // can drop at any moment, and a stray rejection on a detached callback (or a
    // throw that escapes one) must NOT take the whole process down — otherwise
    // Docker restarts it (dropping every session) and a bare Windows run just dies
    // ("connection pipe closed", bot offline). Log and keep serving; the bridge's
    // own watcher reconnects the dropped pipe. Targeted handlers still cover the
    // known paths (e.g. the hook-client send deferreds) — these only catch what
    // slips through, and surface its stack so the real source can be fixed.
    process.on('unhandledRejection', (reason) => {
        log.error(
            'unhandledRejection (kept alive): %s',
            reason instanceof Error ? (reason.stack ?? reason.message) : String(reason),
        );
    });
    process.on('uncaughtException', (error) => {
        log.error('uncaughtException (kept alive): %s', error.stack ?? error.message);
    });
}

async function main() {
    if (isMockModeEnabled()) {
        await runMockMode();
        return;
    }

    const runtimeConfig = loadRuntimeConfig();
    await configureFileTransport({
        maxTotalMb: runtimeConfig.logMaxTotalMb ?? DEFAULT_LOG_MAX_TOTAL_MB,
        retainDays: runtimeConfig.logRetainDays ?? DEFAULT_LOG_RETAIN_DAYS,
        perUinEnabled: runtimeConfig.logPerUin ?? DEFAULT_LOG_PER_UIN,
    });
    log.info('SnowLuma starting');
    logRuntimeIntegrity(await getRuntimeIntegrity());

    // One-shot: lift a legacy per-UIN musicSignUrl into the global store before
    // any session (and thus any per-UIN config rewrite) can drop it.
    migrateGlobalSettings();

    // One-shot: purge any persisted phantom accounts (onebot_<garbage>.json) the
    // native hook may have created with a timestamp-shaped UIN (issue #162).
    cleanupInvalidPerUinConfigs();

    const bridgeManager = new BridgeManager();
    bindSystemFaceCatalog(bridgeManager);
    const oneBotManager = new OneBotManager();
    oneBotManager.bind(bridgeManager);
    const autoLoadOnDiscovery = resolveAutoLoad(runtimeConfig.hookAutoLoad);

    // WebUI state-push wiring: HookManager + BridgeManager edges publish
    // `processes` / `qq-list` / `connections` invalidations into a bus the
    // /api/state/stream SSE handler subscribes to (no REST polling required).
    const stateWiring = createStateWiring(bridgeManager);
    const hookManager = new HookManager({
        bridgeManager,
        autoLoadOnDiscovery,
        onSessionsChanged: stateWiring.onSessionsChanged,
    });

    if (autoLoadOnDiscovery) {
        log.info('hook auto-load enabled: every discovered QQ process will be injected');
    }

    // Global notification subsystem (account up/down → webhook). Bound AFTER
    // OneBotManager so the nickname fallback is already populated when it observes.
    // Lifecycle events identify their PID; an older process with the same UIN
    // must not supply facts for a recovered account.
    const notificationManager = createNotificationManager(async (uin, pid) => {
        const found = (await hookManager.listProcesses()).find(
            (p) => p.pid === pid && p.uin === uin,
        );
        return found ? { status: found.status, pid: found.pid, error: found.error } : undefined;
    });
    notificationManager.bind(bridgeManager);

    let stopWebUI: (() => Promise<void>) | undefined;

    if (
        (typeof __BUILD_WEBUI__ !== 'undefined' && __BUILD_WEBUI__) ||
        process.env.SNOWLUMA_DEV_WEBUI === '1'
    ) {
        stopWebUI = (
            await startWebUI({
                port: runtimeConfig.webuiPort || 5099,
                oneBotManager,
                hookManager,
                notificationManager,
                listener: {
                    host: runtimeConfig.webuiHost,
                    tlsEnabled: runtimeConfig.webuiTls?.enabled,
                    trustProxy: runtimeConfig.trustProxy,
                    stateBus: stateWiring.bus,
                    updateRoot,
                    restart: () => {
                        void shutdown('update', RESTART_EXIT_CODE);
                    },
                },
            })
        )?.stop;
    }

    // Graceful shutdown: dispose managers, await log flush, then exit.
    // SIGINT (Ctrl-C) and SIGTERM (Docker/systemd) take the same path.
    const shutdown = installShutdown([
        { label: 'OneBot shutdown failed', run: () => oneBotManager.dispose() },
        { label: 'notification shutdown failed', run: () => notificationManager.dispose() },
        {
            label: 'WebUI shutdown failed',
            run: async () => {
                if (stopWebUI) {
                    await stopWebUI();
                }
            },
        },
        // Observers go deaf before Hook teardown. Hook dispose then emits the
        // same disconnected → PID detach → Bridge closed path as a live drop;
        // those closed edges must not look like a runtime offline.
        { label: 'state wiring shutdown failed', run: () => stateWiring.dispose() },
        { label: 'hook shutdown failed', run: () => hookManager.dispose() },
        { label: 'bridge shutdown failed', run: () => bridgeManager.dispose() },
    ]);
}

function resolveAutoLoad(fromConfig: boolean | undefined): boolean {
    const envRaw = process.env.SNOWLUMA_HOOK_AUTOLOAD;

    if (typeof envRaw === 'string' && envRaw.trim()) {
        const v = envRaw.trim().toLowerCase();

        if (v === '1' || v === 'true' || v === 'yes' || v === 'on') {
            return true;
        }

        if (v === '0' || v === 'false' || v === 'no' || v === 'off') {
            return false;
        }
    }

    return fromConfig === true;
}

if (isMessageStoreMigrationWorkerData(workerData)) {
    runMessageStoreMigrationWorker(workerData).catch(() => {
        process.exitCode = 1;
    });
} else if (updateRoot && !process.env.SNOWLUMA_UPDATE_ROOT) {
    void runApplication(updateRoot);
} else {
    installProcessGuards();
    main().catch(async (error) => {
        log.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
        await closeLogger();
        process.exit(1);
    });
}
