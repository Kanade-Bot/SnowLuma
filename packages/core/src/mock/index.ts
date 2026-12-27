import { configureFileTransport } from '@snowluma/common/log-file-transport';
import { createLogger } from '@snowluma/common/logger';
import {
    DEFAULT_LOG_MAX_TOTAL_MB,
    DEFAULT_LOG_PER_UIN,
    DEFAULT_LOG_RETAIN_DAYS,
    loadRuntimeConfig,
} from '@snowluma/common/runtime';
import { OneBotManager } from '@snowluma/onebot/manager';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { installShutdown, startWebUI } from '../app-lifecycle';
import { createStateWiring } from '../webui/state-wiring';
import { registerMockRoutes } from './routes';
import { MockRuntime } from './runtime';
import { DEFAULT_MOCK_BOT_UIN } from './world/seed';
import { isMockUin } from './world/guards';

const log = createLogger('App');
const DEFAULT_WEBUI_PORT = 5099;

/** `SNOWLUMA_MOCK=1` selects the QQ-less runtime. */
export function isMockModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.SNOWLUMA_MOCK === '1';
}

/** `SNOWLUMA_MOCK_HOME`, else `<cwd>/mock-home`. Always absolute. */
export function resolveMockHome(env: NodeJS.ProcessEnv, cwd: string = process.cwd()): string {
    const configured = env.SNOWLUMA_MOCK_HOME?.trim();
    return path.resolve(cwd, configured || 'mock-home');
}

/** `SNOWLUMA_MOCK_BOT_UIN` must be a plausible QQ number; anything else fails loudly. */
export function resolveMockBotUin(env: NodeJS.ProcessEnv): number {
    const raw = env.SNOWLUMA_MOCK_BOT_UIN?.trim();

    if (raw === undefined || raw === '') {
        return DEFAULT_MOCK_BOT_UIN;
    }

    const value = Number(raw);

    if (!isMockUin(value)) {
        throw new Error(`SNOWLUMA_MOCK_BOT_UIN must be 5-10 digits (at most 4294967295): ${raw}`);
    }

    return value;
}

/** `SNOWLUMA_MOCK_MEDIA_BASE`, else `http://127.0.0.1:<WebUI port>`. */
export function resolveMockMediaBase(env: NodeJS.ProcessEnv, webuiPort: number): string {
    const configured = env.SNOWLUMA_MOCK_MEDIA_BASE?.trim().replace(/\/+$/, '');

    if (configured) {
        return configured;
    }

    return `http://127.0.0.1:${webuiPort}`;
}

/**
 * Mock mode entry: the same OneBot manager, state bus and WebUI as the real
 * runtime, fed by the mock world instead of QQ processes. Everything the
 * process writes (`config/`, `data/`, `logs/`) lands under the mock home,
 * which becomes the working directory before any of them is touched.
 */
export async function runMockMode(): Promise<void> {
    const env = process.env;
    // Validate the environment before anything is created on disk.
    const home = resolveMockHome(env);
    const botUin = resolveMockBotUin(env);
    mkdirSync(home, { recursive: true });
    process.chdir(home);

    const runtimeConfig = loadRuntimeConfig();
    await configureFileTransport({
        maxTotalMb: runtimeConfig.logMaxTotalMb ?? DEFAULT_LOG_MAX_TOTAL_MB,
        retainDays: runtimeConfig.logRetainDays ?? DEFAULT_LOG_RETAIN_DAYS,
        perUinEnabled: runtimeConfig.logPerUin ?? DEFAULT_LOG_PER_UIN,
    });
    log.info('SnowLuma starting (mock mode, home=%s)', home);

    const requestedPort = runtimeConfig.webuiPort || DEFAULT_WEBUI_PORT;
    const runtime = MockRuntime.create({
        home,
        botUin,
        mediaBase: resolveMockMediaBase(env, requestedPort),
    });

    const oneBotManager = new OneBotManager();
    oneBotManager.bind(runtime.sessions);
    const stateWiring = createStateWiring(runtime.sessions);

    const webui = await startWebUI({
        port: requestedPort,
        oneBotManager,
        listener: {
            host: runtimeConfig.webuiHost,
            tlsEnabled: runtimeConfig.webuiTls?.enabled,
            trustProxy: runtimeConfig.trustProxy,
            stateBus: stateWiring.bus,
            routes: (app, helpers) => registerMockRoutes(app, runtime, helpers.sseResponse),
        },
    });

    const stopWebUI = webui?.stop;

    // The listener may have moved to another port; keep media URLs reachable
    // unless the operator pinned a base explicitly.
    if (webui && !env.SNOWLUMA_MOCK_MEDIA_BASE?.trim() && webui.port !== requestedPort) {
        runtime.media.publicBase = resolveMockMediaBase(env, webui.port);
    }

    log.info(
        'mock mode ready: bot=%d WebUI=%s; OneBot HTTP/WS addresses and tokens are in config/onebot_%d.json (SNOWLUMA_ONEBOT_* overrides apply on top)',
        botUin,
        webui ? String(webui.port) : 'unavailable',
        botUin,
    );

    installShutdown([
        { label: 'OneBot shutdown failed', run: () => oneBotManager.dispose() },
        {
            label: 'WebUI shutdown failed',
            run: async () => {
                if (stopWebUI) {
                    await stopWebUI();
                }
            },
        },
        { label: 'state wiring shutdown failed', run: () => stateWiring.dispose() },
        { label: 'mock runtime shutdown failed', run: () => runtime.dispose() },
    ]);
}
