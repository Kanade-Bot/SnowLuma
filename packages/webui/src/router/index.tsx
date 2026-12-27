import {
    createRootRoute,
    createRoute,
    createRouter,
    lazyRouteComponent,
    Outlet,
} from '@tanstack/react-router';
import { AppLayout } from './app-layout';
import { ModeRestricted } from '@/components/mode-restricted';
// Imported eagerly (not lazy): the error / not-found fallbacks must render
// even when a route's own chunk failed to load.
import { ErrorPage, NotFoundPage } from '@/components/pages/status-screens';

// Page components are loaded on demand so the initial paint only ships
// the auth surface + layout shell. With `defaultPreload: 'intent'` set
// below, the router warms the next chunk on hover/focus, so navigation
// still feels instant after the first idle moment. Previously every
// page (overview / config / logs / settings) lived in the single
// ~600 kB bundle that Vite explicitly warned about — config-page edit
// dialog alone pulls in a large form surface that most users never
// touch on first visit.
const rootRoute = createRootRoute({
    component: () => <Outlet />,
});

const appLayoutRoute = createRoute({
    id: 'app-layout',
    getParentRoute: () => rootRoute,
    component: AppLayout,
});

const overviewRoute = createRoute({
    path: '/',
    getParentRoute: () => appLayoutRoute,
    component: lazyRouteComponent(() => import('@/components/pages/overview-page'), 'OverviewPage'),
});

const ProcessesPage = lazyRouteComponent(
    () => import('@/components/pages/processes-page'),
    'ProcessesPage',
);

const processesRoute = createRoute({
    path: '/processes',
    getParentRoute: () => appLayoutRoute,
    // Injecting a real QQ process has no counterpart in mock mode.
    component: () => (
        <ModeRestricted
            modes={['real']}
            title="进程注入仅在真实模式可用"
            description="当前以 SNOWLUMA_MOCK=1 运行：没有需要注入的 QQ 进程，bot 的会话由 mock 世界提供。"
        >
            <ProcessesPage />
        </ModeRestricted>
    ),
});

// Mock workspace: one shell (mode gate, live store, header) with one nav
// entry (`/mock/chat`) covering the whole family.
const mockLayoutRoute = createRoute({
    path: '/mock',
    getParentRoute: () => appLayoutRoute,
    component: lazyRouteComponent(() => import('@/components/mock/mock-shell'), 'MockShell'),
});

export const mockChatRoute = createRoute({
    path: '/chat',
    getParentRoute: () => mockLayoutRoute,
    // Deep links: `?conversation=g_123` opens that chat; `?highlight=<message_id>`
    // highlights the bot-visible message id (used by the debug activity feed).
    validateSearch: (
        search: Record<string, unknown>,
    ): { conversation?: string; highlight?: number } => ({
        ...(typeof search.conversation === 'string' && search.conversation.trim()
            ? { conversation: search.conversation.trim() }
            : {}),
        ...(typeof search.highlight === 'number' && Number.isSafeInteger(search.highlight)
            ? { highlight: search.highlight }
            : {}),
    }),
    component: lazyRouteComponent(
        () => import('@/components/pages/mock-chat-page'),
        'MockChatPage',
    ),
});

const mockContactsRoute = createRoute({
    path: '/contacts',
    getParentRoute: () => mockLayoutRoute,
    component: lazyRouteComponent(
        () => import('@/components/pages/mock-contacts-page'),
        'MockContactsPage',
    ),
});

const mockEventsRoute = createRoute({
    path: '/events',
    getParentRoute: () => mockLayoutRoute,
    component: lazyRouteComponent(
        () => import('@/components/pages/mock-events-page'),
        'MockEventsPage',
    ),
});

const configRoute = createRoute({
    path: '/config',
    getParentRoute: () => appLayoutRoute,
    component: lazyRouteComponent(() => import('@/components/pages/config-page'), 'ConfigPage'),
});

const logsRoute = createRoute({
    path: '/logs',
    getParentRoute: () => appLayoutRoute,
    component: lazyRouteComponent(() => import('@/components/pages/logs-page'), 'LogsPage'),
});

export const debugRoute = createRoute({
    path: '/debug',
    getParentRoute: () => appLayoutRoute,
    // `?conversation=g_123` narrows the live activity to one mock conversation.
    validateSearch: (search: Record<string, unknown>): { conversation?: string } =>
        typeof search.conversation === 'string' && search.conversation.trim()
            ? { conversation: search.conversation.trim() }
            : {},
    component: lazyRouteComponent(() => import('@/components/pages/debug-page'), 'DebugPage'),
});

/** Settings sub-tabs — also the contract for the `?tab=` deep link. */
export const SETTINGS_TABS = [
    'appearance',
    'data',
    'advanced',
    'account',
    'system',
    'storage',
    'notifications',
    'globalConfig',
    'developer',
    'about',
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export const settingsRoute = createRoute({
    path: '/settings',
    getParentRoute: () => appLayoutRoute,
    // `?tab=` deep-links a settings sub-tab (e.g. the sidebar update banner jumps
    // straight to 关于). Unknown/missing → omitted (the page falls back to 外观).
    validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } => {
        const t = search.tab;
        return typeof t === 'string' && (SETTINGS_TABS as readonly string[]).includes(t)
            ? { tab: t as SettingsTab }
            : {};
    },
    component: lazyRouteComponent(() => import('@/components/pages/settings-page'), 'SettingsPage'),
});

const routeTree = rootRoute.addChildren([
    appLayoutRoute.addChildren([
        overviewRoute,
        processesRoute,
        configRoute,
        logsRoute,
        debugRoute,
        settingsRoute,
        mockLayoutRoute.addChildren([mockChatRoute, mockContactsRoute, mockEventsRoute]),
    ]),
]);

export const appRouter = createRouter({
    routeTree,
    defaultPreload: 'intent',
    defaultNotFoundComponent: () => <NotFoundPage />,
    // A route can throw any value, not only an Error; normalise it at the boundary.
    defaultErrorComponent: ({ error, reset }) => (
        <ErrorPage
            error={error instanceof Error ? error : new Error(String(error))}
            reset={reset}
        />
    ),
});

declare module '@tanstack/react-router' {
    interface Register {
        router: typeof appRouter;
    }
}

/** Paths registered on the layout — single source of truth for nav metadata. */
export type AppPath =
    | '/'
    | '/processes'
    | '/config'
    | '/logs'
    | '/debug'
    | '/settings'
    | '/mock/chat'
    | '/mock/contacts'
    | '/mock/events';
