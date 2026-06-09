import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, X, LogOut, ChevronDown, Settings, Check, Sun, Moon, Bell } from 'lucide-react';
import { ChatSidebar } from './ChatSidebar';
import { ChatWindow } from './ChatWindow';
import { useChatStore } from '@/hooks/useChatStore';
import { useAuthStore } from '@/hooks/useAuthStore';
import { useTheme } from '@/hooks/useTheme';
import { apiService } from '@/lib/api';
import type { CloudNotification } from '@/lib/api';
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

  // ── Cloud-automation notification bell ──────────────────────────────────
  // FIX (Notification polling): replaced setInterval(loadNotifications, 30_000)
  // with EventSource (Server-Sent Events).
  //
  // Old approach: every admin user polled /cloud-notifications/ every 30s.
  //   100 admins = 200 HTTP requests/minute, most returning identical data.
  //
  // New approach: each admin opens one persistent SSE connection to
  //   /api/admin/cloud-notifications/stream/
  //   Backend pushes events only when a new notification actually arrives
  //   via Redis pub/sub. Zero wasted requests during idle periods.
  //
  // Two SSE event types:
  //   - 'init'         → initial snapshot (replaces the first loadNotifications call)
  //   - 'notification' → single new notification pushed in real time
  const [notifications, setNotifications] = useState<CloudNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifDropdown, setShowNotifDropdown] = useState(false);
  const sseRef = useRef<EventSource | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await apiService.getCloudNotifications();
      setNotifications(data.notifications ?? []);
      setUnreadCount(data.unread_count ?? 0);
    } catch { /* ignore */ }
  }, []);

  const handleMarkAllRead = async () => {
    try {
      await apiService.markAllCloudNotificationsRead();
      setUnreadCount(0);
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    } catch { /* ignore */ }
  };

  const handleMarkOneRead = async (id: number) => {
    try {
      await apiService.markCloudNotificationRead(id);
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
      setUnreadCount(prev => Math.max(0, prev - 1));
    } catch { /* ignore */ }
  };
  // ────────────────────────────────────────────────────────────────────────

  useEffect(() => {
    loadConversations();
    loadAvailableModels();
    refreshSession();

    // Open SSE stream for admin users (replaces 30s polling interval)
    if (getRole() === 'admin') {
      const apiBase = (() => {
        const origin = window.location.origin;
        if (origin.includes('localhost')) return 'http://localhost:8000/api';
        return `${origin}/api`;
      })();

      // Include auth token in URL as query param — EventSource doesn't support headers
      const { token } = useAuthStore.getState();
      const sseUrl = `${apiBase}/admin/cloud-notifications/stream/?token=${token ?? ''}`;
      const es = new EventSource(sseUrl);

      // Initial snapshot — replaces the old loadNotifications() call on mount
      es.addEventListener('init', (e: MessageEvent) => {
        try {
          const payload = JSON.parse(e.data);
          setNotifications(payload.notifications ?? []);
          setUnreadCount(payload.unread_count ?? 0);
        } catch { /* ignore malformed */ }
      });

      // Real-time push — single new notification arriving
      es.addEventListener('notification', (e: MessageEvent) => {
        try {
          const notif: CloudNotification = JSON.parse(e.data);
          setNotifications(prev => [notif, ...prev].slice(0, 50));
          setUnreadCount(prev => prev + 1);
        } catch { /* ignore malformed */ }
      });

      es.onerror = () => {
        // Browser auto-reconnects on error — no manual retry needed
        console.warn('SSE connection lost, browser will retry...');
      };

      sseRef.current = es;
    }

    return () => {
      sseRef.current?.close();
      sseRef.current = null;
    };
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

  // sessionTick increments every 1s to trigger re-render for the countdown display
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const sessionRemainingSeconds = (() => {
    if (!sessionSnapshot?.session) return null;
    const remaining = sessionSnapshot.session.remaining_seconds;
    if (remaining === null || remaining === undefined) return null;
    if (!sessionSnapshot.session.is_active) return Math.max(0, remaining);
    const elapsedSeconds = Math.floor((Date.now() - sessionSnapshot.receivedAt) / 1000);
    return Math.max(0, remaining - elapsedSeconds - sessionTick + sessionTick);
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
            hasDocumentConverter={user?.has_document_converter || user?.is_superuser}
            hasPresentationCreator={user?.has_presentation_creator || user?.is_superuser}
            presentationTiers={user?.presentation_quality_tiers || []}
            cloudRole={user?.cloud_role}
            userGiniRole={user?.role}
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

          {/* Cloud-automation notification bell (admin only) */}
          {getRole() === 'admin' && (
            <div className="relative shrink-0">
              <button
                onClick={() => { setShowNotifDropdown(v => !v); if (!showNotifDropdown) loadNotifications(); }}
                className="relative w-9 h-9 rounded-xl flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all hover:scale-105 active:scale-95 tap-target"
                aria-label="Cloud notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-0.5 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center leading-none">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {showNotifDropdown && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowNotifDropdown(false)} />
                  <div className="absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-border/60 bg-popover shadow-xl z-20 overflow-hidden animate-scale-in">
                    {/* Header */}
                    <div className="flex items-center justify-between px-4 py-3 border-b border-border/60">
                      <div>
                        <span className="text-sm font-semibold">Cloud Requests</span>
                        {unreadCount > 0 && (
                          <span className="ml-2 text-xs text-muted-foreground">{unreadCount} unread</span>
                        )}
                      </div>
                      {unreadCount > 0 && (
                        <button
                          onClick={handleMarkAllRead}
                          className="text-xs text-primary hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>

                    {/* Notification list */}
                    <div className="max-h-80 overflow-y-auto scrollbar-thin">
                      {notifications.length === 0 ? (
                        <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                          No approval requests yet
                        </div>
                      ) : (
                        notifications.map(n => (
                          <div
                            key={n.id}
                            onClick={() => !n.is_read && handleMarkOneRead(n.id)}
                            className={cn(
                              'px-4 py-3 border-b border-border/40 last:border-0 cursor-pointer transition-colors hover:bg-muted/50',
                              !n.is_read && 'bg-primary/5'
                            )}
                          >
                            <div className="flex items-start gap-2.5">
                              {/* Severity dot */}
                              <div className={cn(
                                'mt-1.5 w-2 h-2 rounded-full shrink-0',
                                n.severity === 'error'   && 'bg-destructive',
                                n.severity === 'warning' && 'bg-amber-500',
                                n.severity === 'info'    && 'bg-primary',
                              )} />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-foreground leading-tight">{n.title}</p>
                                <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{n.message}</p>
                                <p className="text-[10px] text-muted-foreground/60 mt-1">
                                  {new Date(n.created_at).toLocaleString()}
                                </p>
                              </div>
                              {!n.is_read && (
                                <div className="w-1.5 h-1.5 rounded-full bg-primary shrink-0 mt-1.5" />
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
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
