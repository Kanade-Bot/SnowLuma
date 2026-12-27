import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Hono, Context } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { injectWebuiTarget, type WebuiTarget } from '@snowluma/common/webui-target';

export interface StaticRootCandidates {
    /** The client bundled next to the running code: `<bundle dir>/client`. */
    bundled: string;
    /** What `pnpm --filter webui build` emits: `<monorepo>/dist/client`. */
    devBuild: string;
    /** `SNOWLUMA_DEV_WEBUI=1`: a source run (`tsx`), which has no bundled client. */
    devWebui: boolean;
}

export interface StaticRoot {
    root: string;
    source: 'bundled' | 'dev-build' | 'missing';
    /** Build time of the served `index.html`, when there is one. */
    builtAt: Date | null;
}

/**
 * Picks the directory to serve the client from. A release always carries the
 * bundled client. Sources do not, so a dev run falls back to the Vite build
 * output in the monorepo: `pnpm --filter webui build` is then all it takes to
 * get the UI on the API port instead of the "bundle not found" hint.
 */
export function resolveStaticRoot({
    bundled,
    devBuild,
    devWebui,
}: StaticRootCandidates): StaticRoot {
    const from = (root: string, source: StaticRoot['source']): StaticRoot => {
        const index = path.join(root, 'index.html');

        if (!existsSync(index)) {
            return { root, source: 'missing', builtAt: null };
        }

        return { root, source, builtAt: statSync(index).mtime };
    };

    if (!devWebui) {
        return from(bundled, 'bundled');
    }

    const release = from(bundled, 'bundled');

    if (release.source !== 'missing') {
        return release;
    }

    const build = from(devBuild, 'dev-build');

    return build.source === 'missing' ? release : build;
}

/**
 * One startup line for the dev cases a developer can act on: a stale build or
 * no build at all. Releases serve the bundled client and get nothing.
 */
export function describeStaticRoot(resolved: StaticRoot): string | null {
    if (resolved.source === 'bundled') {
        return null;
    }

    if (resolved.source === 'missing') {
        return 'WebUI client bundle not found; run `pnpm --filter webui build` first, or use `pnpm dev:web` (:5178)';
    }

    return `serving the built WebUI from ${resolved.root} (built ${resolved.builtAt?.toISOString() ?? 'unknown'}); \`pnpm --filter webui build\` refreshes it, \`pnpm dev:web\` serves the dev server on :5178`;
}

/** All document entry paths share runtime injection, including direct index.html requests. */
export function registerStaticFrontend(app: Hono, root: string, target: WebuiTarget | null): void {
    const indexPath = path.join(root, 'index.html');

    const document = (c: Context) => {
        if (!existsSync(indexPath)) {
            return c.text(
                'WebUI client bundle not found. Run `pnpm --filter webui build` (or use the dev server on :5178).',
                404,
            );
        }

        // A packaged frontend can be reused with a different deployment target on restart.
        c.header('Cache-Control', 'no-store');
        return c.html(injectWebuiTarget(readFileSync(indexPath, 'utf8'), target));
    };

    app.get('/', document);
    app.get('/index.html', document);
    app.use('/*', serveStatic({ root }));
    app.get('*', (c) => {
        if (['/api/', '/avatar/', '/ui-asset/'].some((prefix) => c.req.path.startsWith(prefix))) {
            return c.text('not found', 404);
        }

        return document(c);
    });
}
