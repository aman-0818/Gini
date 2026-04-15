import { useEffect, useRef, useCallback, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useChatStore } from '@/hooks/useChatStore';
import { MessageBubble } from './MessageBubble';
import { ThinkingIndicator } from './ThinkingIndicator';
import { ChatInput } from './ChatInput';
import { EmptyChat } from './EmptyChat';
import { apiService } from '@/lib/api';
import { useAuthStore } from '@/hooks/useAuthStore';
import type { Message } from '@/types/chat';

interface ChatWindowProps {
  chatId: string | null;
  onConversationsUpdated?: () => Promise<void>;
}

export function ChatWindow({ chatId, onConversationsUpdated }: ChatWindowProps) {
  const {
    messages,
    setMessages,
    addMessage,
    streamingStatus,
    setStreamingStatus,
    streamingContent,
    setStreamingContent,
    appendStreamingContent,
    chatMode,
    attachedDocuments,
    clearDocuments,
    presentationTheme,
    slideCount,
  } = useChatStore();

  const { selectedModel, selectedModelId } = useAuthStore();

  const messagesEndRef     = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isAtBottomRef      = useRef(true);
  const cleanupRef         = useRef<(() => void) | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const streamTimeoutRef   = useRef<number | null>(null);
  const stopRequestedRef   = useRef(false);

  const [showScrollBtn, setShowScrollBtn] = useState(false);

  // ── Scroll helpers ─────────────────────────────────────────────────
  const scrollToBottom = useCallback((instant = false) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: instant ? 'auto' : 'smooth' });
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distFromBottom < 120;
    isAtBottomRef.current = atBottom;
    setShowScrollBtn(!atBottom);
  }, []);

  // Auto-scroll while streaming — only if user is at bottom
  useEffect(() => {
    if (streamingContent && isAtBottomRef.current) {
      scrollToBottom(true);
    }
  }, [streamingContent, scrollToBottom]);

  // Scroll when a committed message is added
  useEffect(() => {
    if (messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role === 'user') {
      isAtBottomRef.current = true;
      setShowScrollBtn(false);
      scrollToBottom();
    } else if (isAtBottomRef.current) {
      scrollToBottom();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length]);

  // Load messages when chat changes
  useEffect(() => {
    if (chatId) {
      loadConversation(chatId);
    } else {
      setMessages([]);
    }
    setStreamingStatus('idle');
    setStreamingContent('');
    isAtBottomRef.current = true;
    setShowScrollBtn(false);

    if (cleanupRef.current) {
      cleanupRef.current();
      cleanupRef.current = null;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  useEffect(() => {
    return () => { if (cleanupRef.current) cleanupRef.current(); };
  }, []);

  const loadConversation = async (conversationId: string) => {
    try {
      const conversation = await apiService.getConversation(parseInt(conversationId));
      const formattedMessages: Message[] = conversation.messages.map((msg: any) => ({
        id: msg.id.toString(),
        chat_id: conversationId,
        role: msg.role as 'user' | 'assistant',
        content: msg.content,
        created_at: msg.created_at,
        token_count: msg.token_count,
        pptx_url: msg.pptx_url || undefined,
        pptx_theme: msg.pptx_theme || undefined,
        style_suggestions: msg.style_suggestions || undefined,
      }));
      setMessages(formattedMessages);
      setTimeout(() => scrollToBottom(true), 50);
    } catch (error) {
      console.error('Failed to load conversation:', error);
      setMessages([]);
    }
  };

  const handleSendMessage = useCallback(
    async (content: string) => {
      if (!selectedModel) return;

      isAtBottomRef.current = true;
      setShowScrollBtn(false);
      scrollToBottom();

      const currentChatId = chatId;
      stopRequestedRef.current = false;
      if (abortControllerRef.current) abortControllerRef.current.abort();
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      const userMessage: Message = {
        id: `temp-${Date.now()}`,
        chat_id: currentChatId || 'new',
        role: 'user',
        content,
        created_at: new Date().toISOString(),
      };

      addMessage(userMessage);
      setStreamingStatus('waiting');
      setStreamingContent('');

      const documentIds = attachedDocuments.map((d) => d.id);
      const opts = {
        conversationId: currentChatId ? parseInt(currentChatId) : undefined,
        llmProviderId: selectedModelId ?? undefined,
        llmProvider: selectedModel,
        chatMode,
        documentIds: documentIds.length > 0 ? documentIds : undefined,
        presentationTheme: chatMode === 'presentation' ? presentationTheme : undefined,
        slideCount: chatMode === 'presentation' ? slideCount : undefined,
      };

      if (chatMode === 'presentation') {
        try {
          const response = await apiService.sendChatMessage(content, opts, abortController.signal);
          if (documentIds.length > 0) clearDocuments();
          if (!currentChatId) {
            useChatStore.getState().setCurrentChat(response.conversation_id.toString());
            if (onConversationsUpdated) await onConversationsUpdated().catch(console.error);
          }
          addMessage({
            id: response.message_id?.toString() ?? `ai-${Date.now()}`,
            chat_id: response.conversation_id.toString(),
            role: 'assistant',
            content: response.response,
            created_at: new Date().toISOString(),
            token_count: response.token_count,
            pptx_url: response.pptx_url || undefined,
            style_suggestions: response.style_suggestions || undefined,
            pptx_theme: response.pptx_theme || undefined,
          });
          setStreamingStatus('idle');
          setStreamingContent('');
        } catch (error) {
          if (abortController.signal.aborted) { setStreamingStatus('idle'); setStreamingContent(''); return; }
          setStreamingStatus('idle');
          setStreamingContent('');
          addMessage({
            id: `error-${Date.now()}`,
            chat_id: currentChatId || 'new',
            role: 'assistant',
            content: `Error: ${error instanceof Error ? error.message : 'Failed to get response.'}`,
            created_at: new Date().toISOString(),
          });
        }
        return;
      }

      const firstTokenRef = { received: false };

      // Timeout: agar 60 seconds mein pehla token na aaye → abort
      streamTimeoutRef.current = window.setTimeout(() => {
        if (!firstTokenRef.received) {
          abortController.abort();
          setStreamingStatus('idle');
          setStreamingContent('');
          addMessage({
            id: `error-${Date.now()}`,
            chat_id: currentChatId || 'new',
            role: 'assistant',
            content: 'Error: Request timed out. The server took too long to respond.',
            created_at: new Date().toISOString(),
          });
        }
      }, 60000);

      try {
        await apiService.streamChatMessage(
          content,
          opts,
          {
            onToken: (token) => {
              if (stopRequestedRef.current || abortController.signal.aborted) return;
              if (!firstTokenRef.received) {
                firstTokenRef.received = true;
                // First token received — clear the timeout
                if (streamTimeoutRef.current) {
                  clearTimeout(streamTimeoutRef.current);
                  streamTimeoutRef.current = null;
                }
                setStreamingStatus('streaming');
              }
              appendStreamingContent(token);
            },
            onDone: async (data) => {
              const finalContent = useChatStore.getState().streamingContent;
              addMessage({
                id: `ai-${Date.now()}`,
                chat_id: data.conversation_id.toString(),
                role: 'assistant',
                content: finalContent,
                created_at: new Date().toISOString(),
                token_count: data.token_count,
              });
              setStreamingStatus('idle');
              setStreamingContent('');
              if (documentIds.length > 0) clearDocuments();
              if (!currentChatId) {
                useChatStore.getState().setCurrentChat(data.conversation_id.toString());
                if (onConversationsUpdated) await onConversationsUpdated().catch(console.error);
              }
            },
            onError: (err) => {
              setStreamingStatus('idle');
              setStreamingContent('');
              addMessage({
                id: `error-${Date.now()}`,
                chat_id: currentChatId || 'new',
                role: 'assistant',
                content: `Error: ${err}`,
                created_at: new Date().toISOString(),
              });
            },
          },
          abortController.signal
        );

        if (!firstTokenRef.received) setStreamingStatus('idle');
      } catch (error) {
        if (abortController.signal.aborted) { setStreamingStatus('idle'); setStreamingContent(''); return; }
        setStreamingStatus('idle');
        setStreamingContent('');
        addMessage({
          id: `error-${Date.now()}`,
          chat_id: currentChatId || 'new',
          role: 'assistant',
          content: `Error: ${error instanceof Error ? error.message : 'Failed to get response.'}`,
          created_at: new Date().toISOString(),
        });
      }
    },
    [
      chatId, selectedModel, selectedModelId, chatMode, attachedDocuments,
      addMessage, setStreamingStatus, setStreamingContent, appendStreamingContent,
      clearDocuments, onConversationsUpdated, scrollToBottom,
    ]
  );

  const handleStop = useCallback(() => {
    stopRequestedRef.current = true;
    if (abortControllerRef.current) abortControllerRef.current.abort();
    if (streamTimeoutRef.current) { clearTimeout(streamTimeoutRef.current); streamTimeoutRef.current = null; }

    // Save whatever was streamed so far — don't discard partial response
    const partial = useChatStore.getState().streamingContent;
    if (partial && partial.trim()) {
      addMessage({
        id: `ai-${Date.now()}`,
        chat_id: chatId ?? 'new',
        role: 'assistant',
        content: partial,
        created_at: new Date().toISOString(),
      });
    }

    setStreamingStatus('idle');
    setStreamingContent('');
  }, [chatId, addMessage, setStreamingStatus, setStreamingContent]);

  cleanupRef.current = () => {
    if (abortControllerRef.current) abortControllerRef.current.abort();
    if (streamTimeoutRef.current) { clearTimeout(streamTimeoutRef.current); streamTimeoutRef.current = null; }
    setStreamingStatus('idle');
    setStreamingContent('');
  };

  const isInputDisabled = streamingStatus !== 'idle';
  const showThinking    = streamingStatus === 'waiting';
  const showStreaming   = streamingStatus === 'streaming' && streamingContent;

  return (
    <div className="flex flex-col h-full bg-background relative">
      {/* Messages */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto scrollbar-thin"
      >
        {messages.length === 0 && !showThinking && !showStreaming ? (
          <EmptyChat onSelectPrompt={handleSendMessage} />
        ) : (
          <div className="max-w-3xl mx-auto py-6 sm:py-8 px-3 sm:px-6 space-y-6 sm:space-y-7">
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}

            {showThinking && <ThinkingIndicator />}

            {showStreaming && (
              <MessageBubble
                message={{
                  id: 'streaming',
                  chat_id: chatId ?? 'new',
                  role: 'assistant',
                  content: streamingContent,
                  created_at: new Date().toISOString(),
                }}
                isStreaming
              />
            )}

            <div ref={messagesEndRef} className="h-2" />
          </div>
        )}
      </div>

      {/* Floating scroll-to-bottom button */}
      {showScrollBtn && (
        <button
          onClick={() => { isAtBottomRef.current = true; setShowScrollBtn(false); scrollToBottom(); }}
          className="absolute bottom-24 right-4 sm:right-6 z-20 w-9 h-9 rounded-full bg-primary text-white shadow-lg shadow-primary/30 flex items-center justify-center hover:scale-110 active:scale-95 transition-all animate-scale-in"
          aria-label="Scroll to bottom"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      )}

      <ChatInput
        onSend={handleSendMessage}
        onStop={handleStop}
        showStop={isInputDisabled}
        disabled={false}
        isWaiting={streamingStatus === 'waiting'}
        placeholder={chatId ? 'Message GINI…' : 'Start a conversation…'}
      />
    </div>
  );
}
