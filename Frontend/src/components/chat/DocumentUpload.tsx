import { useState, useRef } from 'react';
import { Paperclip, X, FileText, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiService } from '@/lib/api';
import { useChatStore } from '@/hooks/useChatStore';
import type { UploadedDocument } from '@/types/chat';

interface DocumentUploadProps {
  className?: string;
}

export function DocumentUpload({ className }: DocumentUploadProps) {
  const { attachedDocuments, addDocument, removeDocument } = useChatStore();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError(null);
    setUploading(true);

    try {
      const doc = await apiService.uploadDocument(file);
      addDocument(doc);
    } catch (err: any) {
      setError(err.message || 'Upload failed');
    } finally {
      setUploading(false);
      // Reset input so the same file can be selected again
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {/* Attached documents */}
      {attachedDocuments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachedDocuments.map((doc) => (
            <DocumentChip key={doc.id} doc={doc} onRemove={() => removeDocument(doc.id)} />
          ))}
        </div>
      )}

      {/* Upload button */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className={cn(
            'flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs',
            'text-muted-foreground hover:text-foreground hover:bg-muted transition-colors',
            uploading && 'opacity-50 cursor-not-allowed'
          )}
        >
          {uploading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Paperclip className="w-4 h-4" />
          )}
          {uploading ? 'Uploading...' : 'Attach file'}
        </button>
        {error && <span className="text-xs text-destructive">{error}</span>}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx,.txt,.md,.csv,.xlsx"
        onChange={handleFileSelect}
        className="hidden"
      />
    </div>
  );
}

function DocumentChip({
  doc,
  onRemove,
}: {
  doc: UploadedDocument;
  onRemove: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted text-xs">
      <FileText className="w-3.5 h-3.5 text-muted-foreground" />
      <span className="max-w-[120px] truncate">{doc.original_filename}</span>
      <button
        onClick={onRemove}
        className="text-muted-foreground hover:text-destructive transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
