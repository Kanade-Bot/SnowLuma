// pnpm --filter @snowluma/common bench
import { describe, test, vi } from 'vitest';

vi.stubEnv('SNOWLUMA_LOG_LEVEL', 'trace');
vi.stubEnv('SNOWLUMA_LOG_FILE', '0');
vi.stubEnv('SNOWLUMA_LOG_FILE_LEVEL', 'debug');
vi.stubEnv('SNOWLUMA_TRACE_BUFFER', '5000');
const { createLogger, getLogSnapshot, getRecentLogs, setLogLevel } = await import('../src/logger');
const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
const log = createLogger('Benchmark');

for (let i = 0; i < 5000; i += 1) {
    log.trace('trace %d', i);

    if (i % 5 === 0) {
        log.info('normal %d', i);
    }
}

stdout.mockRestore();

describe('6,000 retained records', () => {
    test('recent 30', async ({ bench }) => {
        await bench('recent 30', () => {
            getRecentLogs(30);
        }).run();
    });
    test('recent 300', async ({ bench }) => {
        await bench('recent 300', () => {
            getRecentLogs(300);
        }).run();
    });
    test('complete export', async ({ bench }) => {
        await bench('complete export', () => {
            getLogSnapshot();
        }).run();
    });
});

setLogLevel('info');

describe('file-only debug records with disk disabled', () => {
    test('format and route debug', async ({ bench }) => {
        await bench('format and route debug', () => {
            log.debug('packet command=%s bytes=%d', 'Example.Service', 1024);
        }).run();
    });
});
