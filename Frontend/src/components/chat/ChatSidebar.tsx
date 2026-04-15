import { Plus, MessageSquare, Search, Trash2, Pencil, Check, X, FileType, Presentation, Cloud } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useChatStore } from '@/hooks/useChatStore';
import { useAuthStore } from '@/hooks/useAuthStore';
import { apiService } from '@/lib/api';
import { cn } from '@/lib/utils';
import { formatDistanceToNow } from 'date-fns';
import { useState, useRef, useEffect } from 'react';
import type { Chat } from '@/types/chat';

interface ChatSidebarProps {
  chats: Chat[];
  onNewChat: () => void;
  onDeleteChat: (chatId: string) => void;
  onRenameChat: (chatId: string, newTitle: string) => void;
  user: { name: string; email: string };
  hasDocumentConverter?: boolean;
  hasPresentationCreator?: boolean;
  presentationTiers?: string[];
  cloudRole?: 'none' | 'cloud_admin' | 'cloud_operator' | 'cloud_viewer';
  userGiniRole?: 'admin' | 'user';
}

function groupChatsByDate(chats: Chat[]) {
  const now = new Date();
  const startOfToday    = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday.getTime() - 86400000);
  const startOfWeek     = new Date(startOfToday.getTime() - 6 * 86400000);

  const groups: { label: string; chats: Chat[] }[] = [
    { label: 'Today',           chats: [] },
    { label: 'Yesterday',       chats: [] },
    { label: 'Previous 7 Days', chats: [] },
    { label: 'Older',           chats: [] },
  ];

  for (const chat of chats) {
    const updated = new Date(chat.updated_at);
    if      (updated >= startOfToday)     groups[0].chats.push(chat);
    else if (updated >= startOfYesterday) groups[1].chats.push(chat);
    else if (updated >= startOfWeek)      groups[2].chats.push(chat);
    else                                  groups[3].chats.push(chat);
  }

  return groups.filter((g) => g.chats.length > 0);
}

export function ChatSidebar({ chats, onNewChat, onDeleteChat, onRenameChat, user, hasDocumentConverter, hasPresentationCreator, presentationTiers, cloudRole, userGiniRole }: ChatSidebarProps) {
  const { currentChatId, setCurrentChat } = useChatStore();
  const { token } = useAuthStore();
  const navigate = useNavigate();
  const [searchQuery,    setSearchQuery]   = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingChatId,  setEditingChatId]  = useState<string | null>(null);
  const [editingTitle,   setEditingTitle]   = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingChatId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingChatId]);

  const filteredChats = chats.filter((chat) =>
    chat.title.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const groups = searchQuery
    ? [{ label: 'Results', chats: filteredChats }]
    : groupChatsByDate(filteredChats);

  const getInitials = (name: string) =>
    name.split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2);

  const getLlmLogo = (provider?: string) => {
    if (!provider) return null;
    const n = provider.toLowerCase();
    if (n === 'openai') return { src: '/gpt.png',   alt: 'ChatGPT' };
    if (n === 'gemini') return { src: '/gemini.png', alt: 'Gemini' };
    if (n === 'claude') return { src: '/claude.png', alt: 'Claude' };
    if (n === 'llama')  return { src: '/meta.png',   alt: 'Meta Llama' };
    return null;
  };

  const startRename = (chat: Chat, e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteId(null);
    setEditingChatId(chat.id);
    setEditingTitle(chat.title);
  };

  const commitRename = (chatId: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed && trimmed !== chats.find(c => c.id === chatId)?.title) {
      onRenameChat(chatId, trimmed);
    }
    setEditingChatId(null);
  };

  const cancelRename = () => {
    setEditingChatId(null);
  };

  const startDelete = (chatId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingChatId(null);
    setConfirmDeleteId(chatId);
  };

  const confirmDelete = (chatId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    onDeleteChat(chatId);
    setConfirmDeleteId(null);
  };

  const cancelDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteId(null);
  };

  // Compute effective cloud role:
  // - Explicit assignment takes priority
  // - Gini admins get cloud_admin by default if no explicit role
  // - Regular users with no explicit role get no cloud access
  const effectiveCloudRole: string | null = (() => {
    if (cloudRole && cloudRole !== 'none') return cloudRole;
    if (userGiniRole === 'admin') return 'cloud_admin';
    return null;
  })();

  const cloudRoleLabel: Record<string, string> = {
    cloud_admin:    'Cloud Admin',
    cloud_operator: 'Cloud Operator',
    cloud_viewer:   'Cloud Viewer',
  };

  const cloudRoleBadgeClass: Record<string, string> = {
    cloud_admin:    'bg-red-500/15 text-red-600',
    cloud_operator: 'bg-blue-500/15 text-blue-600',
    cloud_viewer:   'bg-green-500/15 text-green-600',
  };

  const openCloudAutomation = async () => {
    if (!token) {
      alert('Not authenticated');
      return;
    }

    // Open the window SYNCHRONOUSLY during the click event (user gesture context).
    // If we open it after await, popup blockers will block it.
    const cloudWindow = window.open('', '_blank');
    if (!cloudWindow) {
      alert('Popup blocked — please allow popups for this site and try again.');
      return;
    }
    cloudWindow.document.write(
      '<html><body style="margin:0;min-height:100vh;display:flex;align-items:center;' +
      'justify-content:center;background:#0f172a;font-family:sans-serif;color:#94a3b8">' +
      '<p>Authenticating with Cloud Automation\u2026</p></body></html>'
    );

    try {
      // Step 1: Get Gini RS256 SSO token (apiService handles expired-token refresh automatically)
      const { token: rs256Token } = await apiService.request<{ token: string }>(
        '/accounts/cloud-sso-token/',
        { method: 'POST' },
      );
      if (!rs256Token) throw new Error('No token received from server');

      // Step 2: Exchange RS256 → HS256 via Flask SSO bridge (JSON, no redirect)
      const ssoResp = await fetch('http://localhost:9000/sso/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rs256Token }),
      });

      if (!ssoResp.ok) {
        const errJson = await ssoResp.json().catch(() => ({ error: ssoResp.statusText }));
        throw new Error((errJson as any).error || 'SSO exchange failed');
      }

      const { access_token: hs256Token } = await ssoResp.json() as { access_token: string };
      if (!hs256Token) throw new Error('No access token from SSO bridge');

      // Step 3: Navigate the pre-opened window to Cloud portal with token in URL
      cloudWindow.location.href = `http://localhost:5174/?sso_token=${encodeURIComponent(hs256Token)}`;

    } catch (err) {
      console.error('Cloud automation SSO failed:', err);
      const msg = err instanceof Error ? err.message : String(err);
      cloudWindow.document.write(
        '<html><body style="margin:0;min-height:100vh;display:flex;align-items:center;' +
        'justify-content:center;background:#0f172a;font-family:sans-serif;color:#f87171">' +
        `<p>Error: ${msg}</p></body></html>`
      );
    }
  };

  return (
    <aside className="flex flex-col h-full bg-sidebar text-sidebar-foreground">
      {/* Header */}
      <div className="p-4 border-b border-sidebar-border">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sidebar-primary to-sidebar-primary/70 flex items-center justify-center text-sidebar-primary-foreground text-sm font-bold shrink-0 shadow-sm">
            {getInitials(user.name)}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold truncate">{user.name}</p>
            <p className="text-xs text-sidebar-muted truncate">{user.email}</p>
          </div>
        </div>

        <button
          onClick={onNewChat}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-sidebar-primary via-sidebar-primary/90 to-violet-500/70 text-sidebar-primary-foreground font-semibold text-sm transition-all hover:shadow-lg hover:shadow-sidebar-primary/25 hover:scale-[1.02] active:scale-[0.98] ring-1 ring-sidebar-primary/20"
        >
          <Plus className="w-4 h-4" />
          New Chat
        </button>

        {/* Cloud Automation Button — only visible to users with a cloud role */}
        {effectiveCloudRole && (
          <button
            onClick={openCloudAutomation}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 mt-2 rounded-xl border border-sidebar-border bg-sidebar-accent/60 text-sidebar-foreground text-sm font-medium transition-all hover:bg-sidebar-accent hover:shadow-sm"
            title={`Open Cloud Automation as ${cloudRoleLabel[effectiveCloudRole] ?? effectiveCloudRole}`}
          >
            <Cloud className="w-4 h-4 shrink-0" />
            <span className="truncate">Cloud Automation</span>
            <span className={`text-[9px] font-bold px-1.5 py-px rounded shrink-0 ${cloudRoleBadgeClass[effectiveCloudRole] ?? 'bg-muted text-muted-foreground'}`}>
              {cloudRoleLabel[effectiveCloudRole] ?? effectiveCloudRole}
            </span>
          </button>
        )}

        {/* Feature buttons */}
        {(hasDocumentConverter || hasPresentationCreator) && (
          <div className="flex gap-2 mt-2">
            {hasDocumentConverter && (
              <button
                onClick={() => navigate('/converter')}
                className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-sidebar-border bg-sidebar-accent/60 text-sidebar-foreground text-xs font-medium transition-all hover:bg-sidebar-accent hover:shadow-sm"
                title="Document Converter"
              >
                <FileType className="w-3.5 h-3.5" />
                <span className="truncate">Converter</span>
              </button>
            )}
            {hasPresentationCreator && (
              <button
                onClick={() => navigate('/presentations')}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-sidebar-border bg-sidebar-accent/60 text-sidebar-foreground text-xs font-medium transition-all hover:bg-sidebar-accent hover:shadow-sm"
                title="Presentation Creator"
              >
                <Presentation className="w-3.5 h-3.5" />
                <span className="truncate">PPT</span>
                {(presentationTiers || []).includes('gini_pro') && (
                  <span className="text-[9px] font-bold px-1 py-px rounded bg-violet-500/15 text-violet-600">
                    Gini Pro
                  </span>
                )}
                {(presentationTiers || []).includes('pro') && !(presentationTiers || []).includes('gini_pro') && (
                  <span className="text-[9px] font-bold px-1 py-px rounded bg-amber-500/15 text-amber-600">
                    Pro
                  </span>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Search */}
      <div className="p-3 border-b border-sidebar-border">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-sidebar-muted" />
          <input
            type="text"
            placeholder="Search chats…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-2 text-sm bg-sidebar-accent rounded-lg placeholder:text-sidebar-muted focus:outline-none focus:ring-1 focus:ring-sidebar-ring transition-all"
          />
        </div>
      </div>

      {/* Chat List */}
      <div className="flex-1 overflow-y-auto scrollbar-thin p-2">
        {filteredChats.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-sidebar-muted">
            <MessageSquare className="w-8 h-8 mb-2 opacity-30" />
            <p className="text-sm font-medium">{searchQuery ? 'No matches found' : 'No chats yet'}</p>
            {!searchQuery && (
              <p className="text-xs mt-1 opacity-70">Start a new chat above</p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.label}>
                <p className="px-2 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-sidebar-muted/70">
                  {group.label}
                </p>
                <div className="space-y-0.5">
                  {group.chats.map((chat) => {
                    const isActive   = currentChatId === chat.id;
                    const isEditing  = editingChatId === chat.id;
                    const isConfirm  = confirmDeleteId === chat.id;
                    const logo       = getLlmLogo(chat.llm_provider);

                    return (
                      <div
                        key={chat.id}
                        onClick={() => !isEditing && setCurrentChat(chat.id)}
                        className={cn(
                          'w-full text-left py-2.5 rounded-xl transition-all group cursor-pointer',
                          isActive
                            ? 'sidebar-active-item pr-3 pl-[10px] text-sidebar-accent-foreground'
                            : 'px-3 hover:bg-sidebar-accent/60 text-sidebar-foreground border-l-[2.5px] border-transparent'
                        )}
                      >
                        {/* Delete confirmation inline */}
                        {isConfirm ? (
                          <div className="flex items-center gap-2 animate-scale-in">
                            <span className="flex-1 text-xs text-destructive font-medium">Delete this chat?</span>
                            <button
                              onClick={(e) => confirmDelete(chat.id, e)}
                              className="px-2 py-1 text-[10px] font-semibold rounded-md bg-destructive text-white hover:bg-destructive/90 transition-colors"
                            >
                              Delete
                            </button>
                            <button
                              onClick={cancelDelete}
                              className="p-1 rounded-md hover:bg-sidebar-border/50 transition-colors text-sidebar-muted"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-start gap-3">
                            {/* Logo / Icon */}
                            {logo ? (
                              <img
                                src={logo.src}
                                alt={logo.alt}
                                className={cn('w-4 h-4 mt-0.5 shrink-0 object-contain', !isActive && 'opacity-60')}
                              />
                            ) : (
                              <MessageSquare className={cn('w-4 h-4 mt-0.5 shrink-0', isActive ? 'text-sidebar-primary' : 'text-sidebar-muted')} />
                            )}

                            {/* Title / inline edit */}
                            <div className="flex-1 min-w-0">
                              {isEditing ? (
                                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    ref={editInputRef}
                                    value={editingTitle}
                                    onChange={(e) => setEditingTitle(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') commitRename(chat.id);
                                      if (e.key === 'Escape') cancelRename();
                                    }}
                                    className="flex-1 text-sm bg-background border border-sidebar-ring rounded-md px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-sidebar-ring min-w-0"
                                  />
                                  <button
                                    onClick={() => commitRename(chat.id)}
                                    className="p-1 rounded text-emerald-600 hover:bg-emerald-50 transition-colors shrink-0"
                                    aria-label="Save"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={cancelRename}
                                    className="p-1 rounded text-sidebar-muted hover:bg-sidebar-border/50 transition-colors shrink-0"
                                    aria-label="Cancel"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <p className="text-sm font-medium truncate leading-tight">{chat.title}</p>
                                  <p className="text-xs text-sidebar-muted mt-0.5">
                                    {formatDistanceToNow(new Date(chat.updated_at), { addSuffix: true })}
                                  </p>
                                </>
                              )}
                            </div>

                            {/* Action buttons — visible on hover */}
                            {!isEditing && (
                              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => startRename(chat, e)}
                                  className="p-1.5 rounded-lg text-sidebar-muted hover:text-sidebar-foreground hover:bg-sidebar-border/60 transition-all"
                                  aria-label="Rename chat"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => startDelete(chat.id, e)}
                                  className="p-1.5 rounded-lg text-sidebar-muted hover:text-destructive hover:bg-destructive/10 transition-all"
                                  aria-label="Delete chat"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="p-3 border-t border-sidebar-border">
        <p className="text-xs text-center font-semibold tracking-wide">
          <span className="gradient-text">GINI AIonOS</span>
          <span className="text-sidebar-muted/50"> &nbsp;·&nbsp; Internal Use Only</span>
        </p>
      </div>
    </aside>
  );
}
