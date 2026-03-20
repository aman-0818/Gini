import { cn } from '@/lib/utils';
import { useChatStore } from '@/hooks/useChatStore';

const THEMES = [
  { id: 'midnight',   name: 'Midnight',    bg: '#0B0E1A', accent: '#389CFF' },
  { id: 'sunset',     name: 'Sunset',      bg: '#1A0A1E', accent: '#FF6B6B' },
  { id: 'forest',     name: 'Forest',      bg: '#0A1610', accent: '#00D987' },
  { id: 'ocean',      name: 'Ocean',       bg: '#041220', accent: '#00B4D8' },
  { id: 'royal',      name: 'Royal',       bg: '#100820', accent: '#A85CFF' },
  { id: 'clean_light',name: 'Clean Light', bg: '#FAFAFC', accent: '#3B82F6' },
  { id: 'coral',      name: 'Coral',       bg: '#180C14', accent: '#FF7979' },
  { id: 'arctic',     name: 'Arctic',      bg: '#F4F7FB', accent: '#2263EB' },
  { id: 'neon',       name: 'Neon',        bg: '#05050A', accent: '#00FF9D' },
  { id: 'corporate',  name: 'Corporate',   bg: '#0D131F', accent: '#D4AF37' },
  { id: 'bold',       name: 'Bold',        bg: '#080808', accent: '#FFE000' },
  { id: 'rose_gold',  name: 'Rose Gold',   bg: '#1A1214', accent: '#E09080' },
  { id: 'volcano',    name: 'Volcano',     bg: '#0E0604', accent: '#FF5200' },
  { id: 'slate',      name: 'Slate',       bg: '#F8F9FA', accent: '#0D9E8E' },
];

const SLIDE_COUNTS = [6, 8, 10, 12, 15, 20];

export function PresentationControls() {
  const { presentationTheme, slideCount, setPresentationTheme, setSlideCount } = useChatStore();

  return (
    <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 px-3 py-2.5 space-y-2.5 animate-slide-up">
      {/* Theme picker */}
      <div className="space-y-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-400/80">Theme</span>
        <div className="flex flex-wrap gap-1.5">
          {THEMES.map((t) => {
            const isLight = t.bg.startsWith('#F') || t.bg.startsWith('#E');
            const selected = presentationTheme === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setPresentationTheme(selected ? '' : t.id)}
                title={t.name}
                className={cn(
                  'group relative flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium border transition-all duration-150',
                  selected
                    ? 'border-rose-400/60 ring-1 ring-rose-400/40 scale-105'
                    : 'border-border/40 hover:border-border'
                )}
                style={{ background: t.bg }}
              >
                {/* Accent dot */}
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ background: t.accent }}
                />
                <span style={{ color: isLight ? '#1E293B' : '#FFFFFF' }}>{t.name}</span>
                {selected && (
                  <span
                    className="absolute -top-1 -right-1 w-3 h-3 rounded-full flex items-center justify-center text-white text-[8px] font-bold"
                    style={{ background: t.accent }}
                  >✓</span>
                )}
              </button>
            );
          })}
        </div>
        {!presentationTheme && (
          <p className="text-[10px] text-muted-foreground/50">No theme selected — AI will choose automatically</p>
        )}
      </div>

      {/* Slide count */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-400/80 shrink-0">Slides</span>
        <div className="flex gap-1">
          {SLIDE_COUNTS.map((n) => (
            <button
              key={n}
              onClick={() => setSlideCount(n)}
              className={cn(
                'w-8 h-6 rounded-md text-[11px] font-semibold border transition-all duration-150',
                slideCount === n
                  ? 'bg-rose-500 text-white border-rose-500 shadow-sm shadow-rose-500/30'
                  : 'border-border/50 text-muted-foreground hover:border-rose-400/40 hover:text-foreground'
              )}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
