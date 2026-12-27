import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { MockConversation, MockFaultRule, MockWorld } from '@/lib/api/mock-types';
import { cn } from '@/lib/utils';
import { conversationFromKey, conversationRef } from './conversation';
import { FaultPanel } from './fault-panel';
import { GroupPanel } from './group-panel';
import { PrivatePanel } from './private-panel';

interface InfoPanelProps {
    conversation: MockConversation | null;
    conversationKey: string;
    world: MockWorld | null;
    botUin: number;
    faults: readonly MockFaultRule[];
    /** Narrow screens: back to the stream. */
    onBack: (() => void) | null;
    className?: string;
}

/** Right column: group management or the peer's profile, then the conversation's fault toggles. */
export function InfoPanel({
    conversation,
    conversationKey,
    world,
    botUin,
    faults,
    onBack,
    className,
}: InfoPanelProps) {
    const resolved = conversation ?? conversationFromKey(conversationKey);
    const ref = resolved ? conversationRef(resolved) : null;

    return (
        <section aria-label="会话信息" className={cn('flex min-h-0 flex-col', className)}>
            <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-2 py-2">
                {onBack && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="返回消息"
                        onClick={onBack}
                    >
                        <ArrowLeft className="size-4" aria-hidden="true" />
                    </Button>
                )}
                <h2 className="text-sm font-semibold text-foreground">会话信息</h2>
            </header>
            <ScrollArea className="min-h-0 flex-1">
                {!ref || !resolved ? (
                    <p className="px-3 py-6 text-sm text-muted-foreground">
                        选择一个会话后，这里显示它的资料与管理操作。
                    </p>
                ) : ref.kind === 'group' ? (
                    <GroupPanel groupId={ref.groupId} world={world} botUin={botUin} />
                ) : (
                    <PrivatePanel conversation={resolved} world={world} botUin={botUin} />
                )}
                {ref && (
                    <FaultPanel
                        conversationKey={conversationKey}
                        conversationRef={ref}
                        faults={faults}
                    />
                )}
            </ScrollArea>
        </section>
    );
}
