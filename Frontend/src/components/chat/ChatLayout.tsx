import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, X, LogOut, ChevronDown, Settings, Check, FileType, Sun, Moon } from 'lucide-react';
import { ChatSidebar } from './ChatSidebar';
import { ChatWindow } from './ChatWindow';
import { useChatStore } from '@/hooks/useChatStore';
import { useAuthStore } from '@/hooks/useAuthStore';
import { useTheme } from '@/hooks/useTheme';
import { apiService } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { Chat, LLMProvider } from '@/types/chat';

export function ChatLayout() {
  const { chats, setChats, currentChatId, createChat, removeChat, setCurrentChat, setMessages, updateChatTitle, streamingStatus } = useChatStore();
  const { username, selectedModel, selectedModelId, logout, setSelectedModel, user, getRole, session, refreshSession } = useAuthStore();
  const navigate = useNavigate();
  const { isDark, toggleTheme } = useTheme();
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [showModelDropdown, setShowModelDropdown] = useState(false);
  const [availableModels, setAvailableModels] = useState<LLMProvider[]>([]);
  const [sessionSnapshot, setSessionSnapshot] = useState<{ session: typeof session; receivedAt: number } | null>(null);
  const [sessionTick, setSessionTick] = useState(0);

  useEffect(() => {
    loadConversations();
    loadAvailableModels();
    refreshSession();
  }, []);

  useEffect(() => {
    if (!session) { setSessionSnapshot(null); return; }
    setSessionSnapshot({ session, receivedAt: Date.now() });
  }, [session?.quota_minutes, session?.remaining_seconds, session?.used_seconds, session?.session_started_at, session?.is_active]);

  useEffect(() => {
    if (!sessionSnapshot?.session?.is_active) return;
    const interval = window.setInterval(() => setSessionTick((v) => v + 1), 1000);
    return () => window.clearInterval(interval);
  }, [sessionSnapshot?.session?.is_active]);

  const loadConversations = async () => {
    try {
      const conversations = await apiService.getConversations();
      const formattedChats: Chat[] = conversations.map(conv => ({
        id: conv.id.toString(),
        user_id: 'current-user',
        title: conv.title,
        llm_provider: conv.llm_provider_name,
        llm_provider_name: conv.llm_provider_name,
        llm_provider_display: conv.llm_provider_display,
        chat_mode: conv.chat_mode,
        created_at: conv.created_at,
        updated_at: conv.updated_at,
        message_count: conv.message_count,
        is_active: conv.is_active,
      }));
      setChats(formattedChats);
    } catch (error) {
      console.error('Failed to load conversations:', error);
      setChats([]);
    }
  };

  const loadAvailableModels = async () => {
    try {
      const models = await apiService.getLLMProviders();
      setAvailableModels(models);
    } catch (error) {
      console.error('Failed to load available models:', error);
      setAvailableModels([]);
    }
  };

  useEffect(() => {
    const checkMobile = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (mobile) setIsSidebarOpen(false);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  useEffect(() => {
    if (isMobile && currentChatId) setIsSidebarOpen(false);
  }, [currentChatId, isMobile]);

  const handleNewChat = useCallback(() => {
    setCurrentChat(null);
    setMessages([]);
    if (isMobile) setIsSidebarOpen(false);
  }, [isMobile]);

  const handleDeleteChat = useCallback(async (chatId: string) => {
    try {
      await apiService.deleteConversation(parseInt(chatId));
      removeChat(chatId);
      await loadConversations();
    } catch (error) {
      console.error('Failed to delete conversation:', error);
    }
  }, [removeChat]);

  const handleRenameChat = useCallback(async (chatId: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    try {
      await apiService.updateConversationTitle(parseInt(chatId), trimmed);
      updateChatTitle(chatId, trimmed);
      await loadConversations();
    } catch (error) {
      console.error('Failed to rename conversation:', error);
    }
  }, [updateChatTitle]);

  const userInfo = {
    name: username || user?.username || 'User',
    email: user?.email || '',
  };
  const currentChat = chats.find(c => c.id === currentChatId);

  useEffect(() => {
    if (currentChatId && currentChat?.llm_provider && selectedModel !== currentChat.llm_provider) {
      setSelectedModel(currentChat.llm_provider);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentChatId]);

  const getLlmLogo = (provider?: string) => {
    if (!provider) return null;
    const normalized = provider.toLowerCase();
    if (normalized === 'openai') return { src: '/gpt.png', alt: 'ChatGPT' };
    if (normalized === 'gemini') return { src: '/gemini.png', alt: 'Gemini' };
    if (normalized === 'claude') return { src: '/claude.png', alt: 'Claude' };
    if (normalized === 'llama')  return { src: '/meta.png',   alt: 'Meta Llama' };
    return null;
  };

  const currentLogo = getLlmLogo(currentChat?.llm_provider);

  const sessionRemainingSeconds = (() => {
    if (!sessionSnapshot?.session) return null;
    const remaining = sessionSnapshot.session.remaining_seconds;
    if (remaining === null || remaining === undefined) return null;
    if (!sessionSnapshot.session.is_active) return Math.max(0, remaining);
    const elapsedSeconds = Math.floor((Date.now() - sessionSnapshot.receivedAt) / 1000) + sessionTick * 0;
    return Math.max(0, remaining - elapsedSeconds);
  })();

  const formatDuration = (totalSeconds: number) => {
    const hours   = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return [hours, minutes, seconds].map((v) => v.toString().padStart(2, '0')).join(':');
  };

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-background">
      {/* Mobile overlay backdrop */}
      {isMobile && isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 backdrop-blur-sm z-20 transition-opacity"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <div
        className={cn(
          'h-full transition-all duration-300 ease-in-out z-30',
          isMobile ? 'fixed left-0 top-0' : 'relative',
          isSidebarOpen ? 'w-72' : 'w-0'
        )}
      >
        <div className={cn(
          'h-full w-72 transition-transform duration-300 ease-in-out',
          isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}>
          <ChatSidebar
            chats={chats}
            onNewChat={handleNewChat}
            onDeleteChat={handleDeleteChat}
            onRenameChat={handleRenameChat}
            user={userInfo}
          />
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="relative z-10 h-14 flex items-center px-2 sm:px-4 gap-1.5 sm:gap-3 bg-background/95 backdrop-blur-sm shrink-0 header-gradient-line">
          <button
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-muted transition-all hover:scale-105 active:scale-95 shrink-0 tap-target"
            aria-label={isSidebarOpen ? 'Close sidebar' : 'Open sidebar'}
          >
            {isSidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
<h1 className="text-sm sm:text-base font-semibold truncate">
                {currentChatId ? currentChat?.title || 'Chat' : 'GINI AIonOS'}
              </h1>
              {streamingStatus !== 'idle' && (
                <span
                  className="shrink-0 w-4 h-4 rounded-full border-2 border-primary border-t-transparent animate-spin"
                  title={streamingStatus === 'waiting' ? 'Waiting for response…' : 'Generating…'}
                />
              )}
            </div>
          </div>

          {/* Document Converter */}
          {user?.has_document_converter && (
            <button
              onClick={() => navigate('/converter')}
              className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all hover:scale-105 active:scale-95 shrink-0 tap-target"
              aria-label="Document Converter"
              title="Document Converter"
            >
              <FileType className="w-4 h-4" />
            </button>
          )}

          {/* Model Selector */}
          <div className="relative shrink-0">
            <button
              onClick={() => setShowModelDropdown(!showModelDropdown)}
              className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1.5 rounded-xl text-xs sm:text-sm bg-secondary/80 hover:bg-secondary transition-all border border-border/40 hover:border-border max-w-[120px] sm:max-w-none"
            >
              {availableModels.find(m => m.name === selectedModel)?.has_api_key !== undefined && (
                <div className={cn(
                  'w-2 h-2 rounded-full shrink-0 ring-2 ring-offset-1 ring-offset-background',
                  availableModels.find(m => m.name === selectedModel)?.has_api_key === true
                    ? 'bg-emerald-500 ring-emerald-500/40'
                    : 'bg-amber-500 ring-amber-500/40'
                )} />
              )}
              <span className="font-medium truncate">
                {availableModels.find(m => m.name === selectedModel)?.display_name || 'Model'}
              </span>
              <ChevronDown className={cn('w-3.5 h-3.5 transition-transform shrink-0', showModelDropdown && 'rotate-180')} />
            </button>

            {showModelDropdown && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowModelDropdown(false)} />
                <div className="absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-border/60 bg-popover shadow-xl z-20 py-1.5 animate-scale-in">
                  {availableModels.map((model) => {
                    const logo = getLlmLogo(model.name);
                    return (
                      <button
                        key={model.id}
                        onClick={() => { setSelectedModel(model.name, model.id); setShowModelDropdown(false); }}
                        className={cn(
                          'w-full text-left px-3 py-2.5 sm:py-2 text-sm hover:bg-muted transition-colors flex items-center gap-2.5',
                          selectedModel === model.name && 'bg-muted'
                        )}
                      >
                        {logo ? (
                          <img src={logo.src} alt={logo.alt} className="w-4 h-4 shrink-0 object-contain" />
                        ) : (
                          <div className={cn(
                            'w-1.5 h-1.5 rounded-full shrink-0 ring-1 ring-offset-[1.5px] ring-offset-popover',
                            model.has_api_key ? 'bg-emerald-500 ring-emerald-500/40' : 'bg-amber-500 ring-amber-500/40'
                          )} />
                        )}
                        <span className="flex-1 truncate">{model.display_name}</span>
                        <div className={cn('w-1.5 h-1.5 rounded-full shrink-0', model.has_api_key ? 'bg-emerald-500' : 'bg-amber-500')} />
                        {selectedModel === model.name && <Check className="w-4 h-4 text-primary shrink-0" />}
                      </button>
                    );
                  })}
                  <div className="border-t border-border/60 mt-1 pt-2 px-3 pb-1.5">
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <div className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-emerald-500" /><span>Ready</span></div>
                      <div className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-amber-500" /><span>No API Key</span></div>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Session timer */}
          {sessionSnapshot && (
            <div className="hidden sm:flex items-center gap-1.5 text-xs rounded-xl border border-border/50 px-2.5 py-1.5 bg-muted/40 shrink-0">
              <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-muted-foreground">Session</span>
              {sessionRemainingSeconds === null ? (
                <span className="font-semibold">Unlimited</span>
              ) : (
                <span className="font-semibold tabular-nums">{formatDuration(sessionRemainingSeconds)}</span>
              )}
            </div>
          )}

          {/* Admin button */}
          {getRole() === 'admin' && (
            <button
              onClick={() => navigate('/admin')}
              className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all hover:scale-105 active:scale-95 shrink-0 tap-target"
              aria-label="Admin Panel"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}

          {/* Theme toggle */}
          <button
            onClick={toggleTheme}
            className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all hover:scale-105 active:scale-95 shrink-0 tap-target"
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Light mode' : 'Dark mode'}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Logout */}
          <button
            onClick={logout}
            className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all hover:scale-105 active:scale-95 shrink-0 tap-target"
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </header>

        {/* Mobile session timer */}
        {isMobile && sessionSnapshot && (
          <div className="flex items-center justify-center gap-2 text-xs py-1.5 bg-muted/20 border-b border-border/40">
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-muted-foreground">Session:</span>
            {sessionRemainingSeconds === null ? (
              <span className="font-semibold">Unlimited</span>
            ) : (
              <span className="font-semibold tabular-nums">{formatDuration(sessionRemainingSeconds)}</span>
            )}
          </div>
        )}

        {/* Chat Window */}
        <div className="flex-1 min-h-0 chat-bg-dots">
          <ChatWindow chatId={currentChatId} onConversationsUpdated={loadConversations} />
        </div>
      </div>
    </div>
  );
}
