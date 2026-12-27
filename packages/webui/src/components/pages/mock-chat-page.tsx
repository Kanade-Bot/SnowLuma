import { useCallback } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { mockChatRoute } from '@/router';
import { MockChatView } from '@/components/mock/chat/mock-chat-view';

/** `/mock/chat`: the tester chats with the bot through the real OneBot pipeline. */
export function MockChatPage() {
    const search = mockChatRoute.useSearch();
    const navigate = useNavigate();

    // `?conversation=` keeps the open chat shareable and survives a reload; `highlight` is
    // dropped on switch because it only describes the message the link pointed at.
    const onConversationChange = useCallback(
        (key: string) => {
            void navigate({ to: '/mock/chat', search: { conversation: key }, replace: true });
        },
        [navigate],
    );

    return <MockChatView search={search} onConversationChange={onConversationChange} />;
}
