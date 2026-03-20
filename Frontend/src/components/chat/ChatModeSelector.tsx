import { cn } from '@/lib/utils';
import { MessageSquare, Code, FileText, BookOpen, Presentation } from 'lucide-react';
import type { ChatMode } from '@/types/chat';

interface ChatModeSelectorProps {
  value: ChatMode;
  onChange: (mode: ChatMode) => void;
  className?: string;
}

const MODES: {
  id: ChatMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  activeClass: string;
  iconColorClass: string;
}[] = [
  {
    id: 'general',
    label: 'General',
    icon: MessageSquare,
    activeClass: 'bg-primary text-primary-foreground shadow-sm shadow-primary/25',
    iconColorClass: 'text-primary',
  },
  {
    id: 'code',
    label: 'Code',
    icon: Code,
    activeClass: 'bg-violet-500 text-white shadow-sm shadow-violet-500/25',
    iconColorClass: 'text-violet-500',
  },
  {
    id: 'summarize',
    label: 'Summarize',
    icon: BookOpen,
    activeClass: 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/25',
    iconColorClass: 'text-emerald-500',
  },
  {
    id: 'document',
    label: 'Document',
    icon: FileText,
    activeClass: 'bg-amber-500 text-white shadow-sm shadow-amber-500/25',
    iconColorClass: 'text-amber-500',
  },
  {
    id: 'presentation',
    label: 'PPT',
    icon: Presentation,
    activeClass: 'bg-rose-500 text-white shadow-sm shadow-rose-500/25',
    iconColorClass: 'text-rose-500',
  },
];

export function ChatModeSelector({ value, onChange, className }: ChatModeSelectorProps) {
  return (
    <div className={cn('flex gap-0.5 sm:gap-1 rounded-xl bg-muted/70 p-1 shrink-0 border border-border/40', className)}>
      {MODES.map(({ id, label, icon: Icon, activeClass, iconColorClass }) => (
        <button
          key={id}
          onClick={() => onChange(id)}
          className={cn(
            'flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium transition-all duration-200 whitespace-nowrap',
            value === id
              ? activeClass
              : 'text-muted-foreground hover:text-foreground hover:bg-background/80'
          )}
        >
          <Icon className={cn(
            'w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0',
            value !== id && iconColorClass
          )} />
          <span className="hidden xs:inline sm:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}
