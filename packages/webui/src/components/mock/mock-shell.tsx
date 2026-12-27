import { createContext, Suspense, useContext, useEffect, type ReactNode } from 'react';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { CircleExclamationPoint, MessageSquareDashed, Radio, Users } from 'lucide-react';
import { SkeletonSwap } from '@/components/interior/skeleton-swap';
import { ModeRestricted } from '@/components/mode-restricted';
import { useMockData, useMockStore, type MockStore } from '@/hooks/use-mock-data';
import { mockAvatarUrl } from '@/lib/api/mock-types';
import { cn } from '@/lib/utils';

const MockStoreContext = createContext<MockStore | null>(null);

/** The shared mock store; only valid inside the `/mock` workspace. */
export function useMockWorkspace(): MockStore {
    const store = useContext(MockStoreContext);

    if (!store) {
        throw new Error('useMockWorkspace must be used inside the mock workspace');
    }

    return store;
}

type MockTab = 'chat' | 'contacts' | 'events';

const TAB_PATHS: Record<MockTab, string> = {
    chat: '/mock/chat',
    contacts: '/mock/contacts',
    events: '/mock/events',
};

function tabOf(pathname: string): MockTab {
    if (pathname.startsWith('/mock/contacts')) {
        return 'contacts';
    }

    return pathname.startsWith('/mock/events') ? 'events' : 'chat';
}

/** `/mock` route component: mode gate, live store, header and section links. */
export function MockShell() {
    return (
        <ModeRestricted
            modes={['mock']}
            title="Mock 工作台未启用"
            description="当前进程以真实模式运行。用 SNOWLUMA_MOCK=1 启动后，这里会提供扮演 QQ 用户的对话、通讯录与事件页面。"
        >
            <MockWorkspace />
        </ModeRestricted>
    );
}

function MockWorkspace() {
    const store = useMockStore();
    const data = useMockData(store);
    const pathname = useRouterState({ select: (s) => s.location.pathname });

    useEffect(() => store.start(), [store]);

    const pending =
        data.world?.requests.filter((request) => request.status === 'pending').length ?? 0;
    const activeFaults = data.faults.filter((rule) => rule.enabled).length;
    const tabs: Array<{ value: MockTab; label: string; icon: ReactNode; badge?: number }> = [
        { value: 'chat', label: '对话', icon: <MessageSquareDashed className="size-4" /> },
        {
            value: 'contacts',
            label: '通讯录',
            icon: <Users className="size-4" />,
            badge: pending > 0 ? pending : undefined,
        },
        {
            value: 'events',
            label: '事件与故障',
            icon: <Radio className="size-4" />,
            badge: activeFaults > 0 ? activeFaults : undefined,
        },
    ];

    return (
        <MockStoreContext.Provider value={store}>
            <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
                <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
                    <MockIdentity />
                    <div className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground">
                        {data.error && (
                            <span
                                role="alert"
                                className="inline-flex items-center gap-1 text-destructive"
                            >
                                <CircleExclamationPoint className="size-3.5" />
                                <span className="truncate">{data.error}</span>
                            </span>
                        )}
                        {data.streamStatus !== 'open' && (
                            <span>
                                {data.streamStatus === 'reconnecting'
                                    ? '实时连接重连中…'
                                    : '实时连接已断开'}
                            </span>
                        )}
                    </div>
                    <nav aria-label="Mock 工作台分区" className="ml-auto flex items-center gap-1">
                        {tabs.map((tab) => {
                            const active = tabOf(pathname) === tab.value;

                            return (
                                <Link
                                    key={tab.value}
                                    to={TAB_PATHS[tab.value]}
                                    aria-current={active ? 'page' : undefined}
                                    className={cn(
                                        'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                                        active
                                            ? 'bg-primary/15 text-primary'
                                            : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground',
                                    )}
                                >
                                    {tab.icon}
                                    {tab.label}
                                    {tab.badge !== undefined && (
                                        <span className="rounded-full bg-primary/20 px-1.5 text-xs tabular-nums">
                                            {tab.badge}
                                        </span>
                                    )}
                                </Link>
                            );
                        })}
                    </nav>
                </header>
                <Suspense fallback={<MockFallback />}>
                    <Outlet />
                </Suspense>
            </div>
        </MockStoreContext.Provider>
    );
}

function MockIdentity() {
    const store = useMockWorkspace();
    const data = useMockData(store);
    const bot = data.statusInfo?.bot ?? {
        uin: data.world?.botUin ?? 0,
        nickname: data.world?.users.find((user) => user.isBot)?.nickname ?? 'Mock bot',
    };
    const online = data.statusInfo?.online ?? data.world?.online ?? false;

    return (
        <div className="flex min-w-0 items-center gap-3">
            <img
                src={mockAvatarUrl(bot.uin)}
                alt=""
                className="size-10 shrink-0 rounded-xl"
                aria-hidden="true"
            />
            <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold">
                    <span className="truncate">{bot.nickname}</span>
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">
                        {bot.uin}
                    </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                        className={cn(
                            'size-1.5 rounded-full',
                            online ? 'bg-success' : 'bg-destructive',
                        )}
                        aria-hidden="true"
                    />
                    {online ? 'bot 在线（mock 会话）' : 'bot 离线（OneBot 会话已断开）'}
                </div>
            </div>
        </div>
    );
}

function MockFallback() {
    return (
        <SkeletonSwap
            ready={false}
            lines={6}
            lineHeight={28}
            barHeight={11}
            reserve={180}
            label="Mock 工作台"
            className="w-full"
        >
            {null}
        </SkeletonSwap>
    );
}
