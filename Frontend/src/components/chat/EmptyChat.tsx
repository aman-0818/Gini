import { cn } from '@/lib/utils';
import { ArrowRight } from 'lucide-react';
import { useAuthStore } from '@/hooks/useAuthStore';

const EXAMPLE_PROMPTS = [
  { icon: '✍️', text: 'Summarize this document for me',            category: 'Docs',     catColor: 'text-rose-500',   borderHover: 'hover:border-rose-500/30' },
  { icon: '💡', text: 'Help me brainstorm ideas for a project',    category: 'Creative', catColor: 'text-violet-500', borderHover: 'hover:border-violet-500/30' },
  { icon: '💻', text: 'Write a Python function that parses JSON',  category: 'Code',     catColor: 'text-blue-500',   borderHover: 'hover:border-blue-500/30' },
  { icon: '📧', text: 'Draft a professional email about a deadline', category: 'Write',  catColor: 'text-primary',    borderHover: 'hover:border-primary/30' },
];

interface EmptyChatProps {
  onSelectPrompt?: (prompt: string) => void;
}

export function EmptyChat({ onSelectPrompt }: EmptyChatProps) {
  const { username, user } = useAuthStore();
  const displayName = username || user?.username || user?.email?.split('@')[0] || 'there';
  const firstName = displayName.split(/[\s._\-@]/)[0].replace(/^./, c => c.toUpperCase());

  return (
    <div className="flex-1 flex items-center justify-center p-6 sm:p-10 min-h-full">
      <div className="max-w-xl w-full animate-slide-up">

        {/* Hero */}
        <div className="text-center mb-10">
          <div className="relative inline-flex mb-5">
            <div className="absolute inset-0 rounded-full bg-primary/12 blur-2xl scale-[2] animate-pulse" />
            <div className="relative w-16 h-16 rounded-full bg-[#0b0f1e] flex items-center justify-center shadow-lg shadow-primary/20 ring-1 ring-primary/15">
              <img src="/aionos-logo.svg" alt="Aionos" className="w-11 h-11 object-contain drop-shadow-lg" />
            </div>
          </div>

          <h2 className="text-2xl sm:text-3xl font-bold mb-2 tracking-tight">
            Welcome, <span className="gradient-text">{firstName}</span> 👋
          </h2>
          <p className="text-sm text-muted-foreground">
            Your AI assistant is ready — ask anything.
          </p>
        </div>

        {/* Prompt grid */}
        {onSelectPrompt && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {EXAMPLE_PROMPTS.map((p, i) => (
              <button
                key={i}
                onClick={() => onSelectPrompt(p.text)}
                className={cn(
                  'group flex items-center gap-3 p-3.5 rounded-2xl border border-border/50 bg-card/60 text-left transition-all duration-200 active:scale-[0.98]',
                  'hover:shadow-sm hover:bg-card',
                  p.borderHover
                )}
              >
                <span className="text-lg shrink-0">{p.icon}</span>
                <span className="flex-1 text-sm text-foreground/70 group-hover:text-foreground transition-colors leading-snug">
                  {p.text}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-muted-foreground/30 group-hover:text-muted-foreground/60 group-hover:translate-x-0.5 transition-all shrink-0" />
              </button>
            ))}
          </div>
        )}

      </div>
    </div>
  );
}
