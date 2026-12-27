#!/usr/bin/env node
// Makes sure the built WebUI exists before a dev start that serves it on the
// API port (`pnpm dev:mock`). Builds it only when it is missing; refresh a
// stale bundle with `pnpm --filter webui build` or `--force` here.

import { existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = path.join(repoRoot, 'dist', 'client', 'index.html');
const force = process.argv.includes('--force');

if (!force && existsSync(bundle)) {
  const builtAt = statSync(bundle).mtime.toISOString();
  console.log(
    `[dev] WebUI bundle present (built ${builtAt}); run \`pnpm --filter webui build\` to refresh it.`,
  );
} else {
  console.log(
    `[dev] ${force ? 'rebuilding the WebUI bundle' : 'no WebUI bundle under dist/client; building it once'} (pnpm --filter webui build)…`,
  );
  const result = spawnSync('pnpm', ['--filter', 'webui', 'build'], {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  if (result.status !== 0) {
    console.error('[dev] WebUI build failed; use the dev server (`pnpm dev:web`, :5178) instead.');
    process.exit(result.status ?? 1);
  }
}
