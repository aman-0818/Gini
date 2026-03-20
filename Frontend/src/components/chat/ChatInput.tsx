import { Send, Square } from 'lucide-react';
import { useState, useRef, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { ChatModeSelector } from './ChatModeSelector';
import { DocumentUpload } from './DocumentUpload';
import { PresentationControls } from './PresentationControls';
import { useChatStore } from '@/hooks/useChatStore';

interface ChatInputProps {
  onSend: (message: string) => void;
  onStop?: () => void;
  disabled?: boolean;
  showStop?: boolean;
  isWaiting?: boolean;
  placeholder?: string;
}

export function ChatInput({
  onSend,
  onStop,
  disabled = false,
  showStop = false,
  isWaiting = false,
  placeholder = 'Type your message…',
}: ChatInputProps) {
  const [message, setMessage] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { chatMode, setChatMode, attachedDocuments } = useChatStore();

  const canSend = message.trim().length > 0 && !disabled;

  const handleSubmit = () => {
    const trimmed = message.trim();
    if (trimmed && !disabled) {
      onSend(trimmed);
      setMessage('');
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = 'auto';
      textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
    }
  }, [message]);

  useEffect(() => {
    if (attachedDocuments.length > 0 && chatMode !== 'document') {
      setChatMode('document');
    }
  }, [attachedDocuments.length]);

  return (
    <div className="border-t border-border/60 bg-background/95 backdrop-blur-sm px-2 sm:px-4 pt-3 pb-3 sm:pb-4 safe-bottom">
      <div className="max-w-3xl mx-auto space-y-2">

        {/* Mode + docs row */}
        <div className="flex items-center justify-between gap-2 overflow-x-auto scrollbar-mobile-hide">
          <ChatModeSelector value={chatMode} onChange={setChatMode} />
          <DocumentUpload />
        </div>

        {/* Presentation controls — shown only in PPT mode */}
        {chatMode === 'presentation' && <PresentationControls />}

        {/* Input box */}
        <div
          className={cn(
            'flex items-end gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 sm:py-3 rounded-2xl bg-card border transition-all duration-200',
            disabled
              ? 'opacity-60 border-border/40'
              : 'input-shadow hover:border-border focus-within:border-primary/40'
          )}
        >
          <textarea
            ref={textareaRef}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            rows={1}
            className="flex-1 resize-none bg-transparent text-sm leading-relaxed placeholder:text-muted-foreground/60 focus:outline-none disabled:cursor-not-allowed max-h-[200px] py-0.5"
          />

          {/* Action button */}
          {showStop ? (
            <button
              onClick={onStop}
              disabled={!onStop}
              className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-all bg-destructive/10 text-destructive hover:bg-destructive hover:text-white active:scale-95 tap-target border border-destructive/30 hover:border-destructive"
              title="Stop generation"
            >
              {isWaiting ? (
                <span className="w-4 h-4 rounded-full border-2 border-destructive border-t-transparent animate-spin" />
              ) : (
                <Square className="w-3.5 h-3.5 fill-current" />
              )}
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={!canSend}
              className={cn(
                'shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-all tap-target',
                canSend
                  ? 'bg-gradient-to-br from-primary to-primary/80 text-white shadow-md shadow-primary/25 hover:shadow-lg hover:shadow-primary/30 hover:scale-105 active:scale-95'
                  : 'bg-muted text-muted-foreground cursor-not-allowed'
              )}
              title="Send message (Enter)"
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Hint */}
        <p className="text-[10px] sm:text-xs text-muted-foreground/50 text-center">
          Press <kbd className="px-1 py-0.5 rounded bg-muted text-[10px] font-mono">Enter</kbd> to send &nbsp;·&nbsp;
          <kbd className="px-1 py-0.5 rounded bg-muted text-[10px] font-mono">Shift+Enter</kbd> for new line
        </p>
      </div>
    </div>
  );
}
