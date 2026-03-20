import { cn } from '@/lib/utils';
import type { Message } from '@/types/chat';
import { FileDown, Palette, Lightbulb, Copy, Check, RefreshCw } from 'lucide-react';
import { memo, useState } from 'react';
import { MarkdownRenderer } from './MarkdownRenderer';
import { apiService } from '@/lib/api';
import { useChatStore } from '@/hooks/useChatStore';

const THEME_COLORS: Record<string, { gradient: string; label: string; bg: string; accent: string }> = {
  midnight:    { gradient: 'from-blue-600 to-indigo-600',   label: '🌙 Midnight',    bg: '#0B0E1A', accent: '#389CFF' },
  sunset:      { gradient: 'from-red-500 to-orange-500',    label: '🌅 Sunset',      bg: '#1A0A1E', accent: '#FF6B6B' },
  forest:      { gradient: 'from-green-600 to-emerald-500', label: '🌲 Forest',      bg: '#0A1610', accent: '#00D987' },
  ocean:       { gradient: 'from-cyan-500 to-blue-500',     label: '🌊 Ocean',       bg: '#041220', accent: '#00B4D8' },
  royal:       { gradient: 'from-purple-600 to-pink-500',   label: '👑 Royal',       bg: '#100820', accent: '#A85CFF' },
  clean_light: { gradient: 'from-slate-400 to-blue-400',    label: '✨ Clean Light', bg: '#FAFAFC', accent: '#3B82F6' },
  coral:       { gradient: 'from-rose-500 to-amber-500',    label: '🪸 Coral',       bg: '#180C14', accent: '#FF7979' },
  arctic:      { gradient: 'from-sky-400 to-violet-400',    label: '❄️ Arctic',      bg: '#F4F7FB', accent: '#2263EB' },
  neon:        { gradient: 'from-green-400 to-cyan-400',    label: '⚡ Neon',        bg: '#05050A', accent: '#00FF9D' },
  corporate:   { gradient: 'from-yellow-600 to-amber-500',  label: '🏢 Corporate',   bg: '#0D131F', accent: '#D4AF37' },
  bold:        { gradient: 'from-yellow-400 to-orange-500', label: '⬛ Bold Black',  bg: '#080808', accent: '#FFE000' },
  rose_gold:   { gradient: 'from-rose-400 to-pink-300',     label: '🌸 Rose Gold',   bg: '#1A1214', accent: '#E09080' },
  volcano:     { gradient: 'from-orange-600 to-red-600',    label: '🌋 Volcano',     bg: '#0E0604', accent: '#FF5200' },
  slate:       { gradient: 'from-teal-500 to-cyan-500',     label: '🎯 Slate Pro',   bg: '#F8F9FA', accent: '#0D9E8E' },
};

interface MessageBubbleProps {
  message: Message;
  isStreaming?: boolean;
}

const RETHEME_LIST = Object.entries(THEME_COLORS).map(([id, v]) => ({ id, label: v.label, bg: v.bg, accent: v.accent }));

export const MessageBubble = memo(function MessageBubble({
  message,
  isStreaming = false,
}: MessageBubbleProps) {
  const isUser      = message.role === 'user';
  const isAssistant = message.role === 'assistant';
  const [copied, setCopied] = useState(false);
  const [showRetheme, setShowRetheme] = useState(false);
  const [rethemeLoading, setRethemeLoading] = useState(false);
  const [localPptxUrl, setLocalPptxUrl] = useState<string | undefined>(message.pptx_url);
  const [localTheme, setLocalTheme] = useState<string | undefined>(message.pptx_theme);
  const { updateMessage } = useChatStore();

  const handleRetheme = async (themeId: string) => {
    const msgDbId = parseInt(message.id);
    if (isNaN(msgDbId)) return;
    setRethemeLoading(true);
    setShowRetheme(false);
    try {
      const result = await apiService.retheme(msgDbId, themeId);
      setLocalPptxUrl(result.pptx_url);
      setLocalTheme(result.pptx_theme);
      updateMessage(message.id, { pptx_url: result.pptx_url, pptx_theme: result.pptx_theme });
    } catch { /* ignore */ } finally {
      setRethemeLoading(false);
    }
  };

  if (message.role === 'system') return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* ignore */ }
  };

  const formattedTime = new Date(message.created_at).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const displayContent =
    isAssistant && localPptxUrl
      ? cleanPresentationContent(message.content)
      : message.content;

  const themeInfo = localTheme ? THEME_COLORS[localTheme] : null;

  /* ── User message ─────────────────────────────────────────────── */
  if (isUser) {
    return (
      <div className="flex justify-end animate-slide-up group/message px-1">
        <div className="max-w-[72%] sm:max-w-[60%]">
          <div className="user-bubble rounded-2xl rounded-br-sm px-4 py-3">
            <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">{message.content}</p>
          </div>
          <div className="flex justify-end items-center gap-2 mt-1 px-1 opacity-0 group-hover/message:opacity-100 transition-opacity duration-150">
            <span className="text-[10px] text-muted-foreground">{formattedTime}</span>
            <button
              onClick={handleCopy}
              className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
              aria-label="Copy"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ── Assistant message ────────────────────────────────────────── */
  return (
    <div className="flex gap-3 animate-slide-up group/message px-1">
      {/* AI avatar — AionosGini logo */}
      <div className="relative shrink-0 mt-0.5">
        <div className={cn(
          'w-7 h-7 rounded-full bg-[#0b0f1e] flex items-center justify-center transition-shadow duration-300 overflow-hidden',
          isStreaming ? 'avatar-streaming' : 'shadow-sm shadow-primary/20'
        )}>
          <img src="/aionos-logo.svg" alt="Aionos" className="w-5 h-5 object-contain" />
        </div>
        {isStreaming && (
          <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 border-[1.5px] border-background animate-pulse" />
        )}
      </div>

      {/* Content — NO background, clean prose with colored left accent */}
      <div className="flex-1 min-w-0 pb-1">
        <div className={cn(
          'ai-response pl-3 border-l-2 transition-colors duration-500',
          isStreaming ? 'border-primary/50' : 'border-primary/20'
        )}>
          <MarkdownRenderer content={displayContent} isStreaming={isStreaming} />
          {isStreaming && isAssistant && (
            <span className="inline-block w-0.5 h-[0.9em] ml-0.5 bg-primary/60 typing-cursor rounded-full align-middle" />
          )}
        </div>

        {/* PPTX Download */}
        {localPptxUrl && (
          <div className="mt-4 pt-3 border-t border-border/30 space-y-3">
            {/* Theme badge + retheme */}
            <div className="flex items-center gap-2 flex-wrap">
              {themeInfo && (
                <div className="flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className={cn('text-xs font-medium px-2.5 py-0.5 rounded-full bg-gradient-to-r text-white', themeInfo.gradient)}>
                    {themeInfo.label}
                  </span>
                </div>
              )}
              <div className="relative">
                <button
                  onClick={() => setShowRetheme(v => !v)}
                  disabled={rethemeLoading}
                  className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-lg border border-border/50 text-muted-foreground hover:text-foreground hover:border-border transition-all"
                >
                  <RefreshCw className={cn('w-3 h-3', rethemeLoading && 'animate-spin')} />
                  {rethemeLoading ? 'Applying…' : 'Change theme'}
                </button>
                {showRetheme && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setShowRetheme(false)} />
                    <div className="absolute left-0 top-full mt-1.5 z-20 bg-popover border border-border/60 rounded-2xl shadow-xl p-2 w-56 animate-scale-in">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-1 mb-1.5">Pick a theme</p>
                      <div className="grid grid-cols-2 gap-1">
                        {RETHEME_LIST.map((t) => {
                          const isLight = t.bg.startsWith('#F') || t.bg.startsWith('#E');
                          return (
                            <button
                              key={t.id}
                              onClick={() => handleRetheme(t.id)}
                              className={cn(
                                'flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-[11px] font-medium border border-transparent hover:border-border/60 transition-all',
                                localTheme === t.id && 'border-primary/40 bg-primary/5'
                              )}
                              style={{ background: t.bg }}
                            >
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: t.accent }} />
                              <span style={{ color: isLight ? '#1E293B' : '#fff' }}>{t.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            <a
              href={localPptxUrl}
              download
              className={cn(
                'inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-sm font-semibold transition-all shadow-lg hover:shadow-xl hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r',
                themeInfo ? themeInfo.gradient : 'from-blue-600 to-blue-500'
              )}
            >
              <FileDown className="w-4 h-4" />
              Download Presentation (.pptx)
            </a>
            {message.style_suggestions && message.style_suggestions.length > 0 && (
              <div className="mt-3 p-3 rounded-xl bg-muted/40 border border-border/40">
                <div className="flex items-center gap-1.5 mb-2">
                  <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Style suggestions</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {message.style_suggestions.map((s, i) => (
                    <span key={i} className="text-xs px-3 py-1.5 rounded-lg bg-background border border-border/60 text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors cursor-default">
                      💡 {s}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Hover action row */}
        {!isStreaming && (
          <div className="flex items-center gap-1 mt-2 opacity-0 group-hover/message:opacity-100 transition-opacity duration-150">
            <span className="text-[10px] text-muted-foreground mr-1">{formattedTime}</span>
            <button
              onClick={handleCopy}
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted transition-all"
              aria-label="Copy"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

function cleanPresentationContent(content: string): string {
  const cleaned = content.replace(/```json[\s\S]*?```/g, '').trim();
  if (cleaned.length > 20) return cleaned;
  try {
    const jsonMatch = content.match(/```json\s*\n?([\s\S]*?)\n?\s*```/);
    if (jsonMatch) {
      const data = JSON.parse(jsonMatch[1]);
      const slides = data.slides || data;
      if (Array.isArray(slides)) {
        const titles = slides.map((s: any) => s.title).filter(Boolean).slice(0, 6);
        const theme = data.theme ? `Theme: **${data.theme}**\n\n` : '';
        return `✨ **Your presentation is ready!**\n\n${theme}**${slides.length} beautifully designed slides** generated:\n${titles.map((t: string, i: number) => `${i + 1}. ${t}`).join('\n')}${slides.length > 6 ? `\n... and ${slides.length - 6} more` : ''}\n\nClick the button below to download your .pptx file.`;
      }
    }
  } catch { /* ignore */ }
  return content;
}
