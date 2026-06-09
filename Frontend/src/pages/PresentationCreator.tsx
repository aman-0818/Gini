import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Upload, Download, Presentation, Trash2, RefreshCw,
  Check, X, Loader2, AlertCircle, History, ShieldX,
  Sparkles, Wand2, FileText, Palette, ChevronDown,
  Layers, Brain, Crown, Eye, RotateCcw,
  Hash, PanelLeft, PenLine,
} from 'lucide-react';
import { apiService } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/hooks/useAuthStore';
import { LoginPage } from '@/components/auth/LoginPage';
import type {
  PresentationJob,
  PresentationAccessInfo,
  PresentationQualityTier,
  UploadedDocument,
} from '@/types/chat';

// ── Helpers ──────────────────────────────────────────────────────────────────

const TIER_META: Record<PresentationQualityTier, {
  label: string; icon: any; desc: string; color: string;
  bg: string; border: string; badge?: string; gradient: string;
}> = {
  pro: {
    label: 'Pro',
    icon: Crown,
    desc: 'GPT + Claude multi-model — top quality PPTX',
    color: 'text-amber-600',
    bg: 'bg-amber-500/10',
    border: 'border-amber-500/30',
    badge: 'Multi-Model',
    gradient: 'from-amber-500 to-orange-500',
  },
  gini_pro: {
    label: 'Gini Pro',
    icon: Sparkles,
    desc: 'Full orchestration — Gamma visual engine',
    color: 'text-violet-600',
    bg: 'bg-violet-500/10',
    border: 'border-violet-500/30',
    badge: 'Gamma AI',
    gradient: 'from-violet-500 to-purple-600',
  },
};

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  completed:  { bg: 'bg-emerald-500/10', text: 'text-emerald-600' },
  generating: { bg: 'bg-blue-500/10',    text: 'text-blue-600' },
  failed:     { bg: 'bg-destructive/10',  text: 'text-destructive' },
  pending:    { bg: 'bg-muted',           text: 'text-muted-foreground' },
};

const SLIDE_COUNT_OPTIONS = [5, 8, 10, 15, 20];

// ── Component ─────────────────────────────────────────────────────────────────

export default function PresentationCreator() {
  const navigate = useNavigate();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { isAuthenticated, user, initializeAuth } = useAuthStore();

  useEffect(() => { initializeAuth(); }, [initializeAuth]);

  // Access & config
  const [accessInfo, setAccessInfo] = useState<PresentationAccessInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Form state
  const [prompt, setPrompt] = useState('');
  const [slideCount, setSlideCount] = useState(10);
  const assignedTiers = (user?.presentation_quality_tiers || ['pro']) as PresentationQualityTier[];
  const [qualityTier, setQualityTier] = useState<PresentationQualityTier>(assignedTiers[0] || 'pro');
  const [selectedTheme, setSelectedTheme] = useState('');
  const [showThemes, setShowThemes] = useState(false);
  const [uploadedDocs, setUploadedDocs] = useState<UploadedDocument[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);

  // Job tracking
  const [isCreating, setIsCreating] = useState(false);
  const [activeJob, setActiveJob] = useState<PresentationJob | null>(null);
  const [, setPollTimer] = useState<ReturnType<typeof setInterval> | null>(null);
  const [fakeProgress, setFakeProgress] = useState(0);

  // History
  const [history, setHistory] = useState<PresentationJob[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  // Error
  const [error, setError] = useState('');

  // Outline preview (Gini Pro only)
  const [isGeneratingOutline, setIsGeneratingOutline] = useState(false);
  const [showOutlinePreview, setShowOutlinePreview] = useState(false);
  const [outlineText, setOutlineText] = useState('');
  const [outlineSuggestions, setOutlineSuggestions] = useState<string[]>([]);
  const outlineRef = useRef<HTMLTextAreaElement>(null);

  // ── Data loading ───────────────────────────────────────────────────────────

  const loadAccess = useCallback(async () => {
    try {
      const data = await apiService.checkPresentationAccess();
      setAccessInfo(data);
      setQualityTier(assignedTiers[0] || 'pro');
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [assignedTiers]);

  const loadHistory = useCallback(async () => {
    try {
      const data = await apiService.getPresentationHistory();
      setHistory(data.presentations);
    } catch (e) { console.error(e); }
  }, []);

  const loadDocuments = useCallback(async () => {
    try {
      const data = await apiService.getDocuments();
      setUploadedDocs(data.filter((d: UploadedDocument) => d.extraction_status === 'completed'));
    } catch (e) { console.error(e); }
  }, []);

  useEffect(() => {
    if (isAuthenticated && (user?.is_superuser || user?.has_presentation_creator)) {
      loadAccess();
      loadHistory();
      loadDocuments();
    } else {
      setLoading(false);
    }
  }, [isAuthenticated, user, loadAccess, loadHistory, loadDocuments]);

  // ── Polling for active job ─────────────────────────────────────────────────

  useEffect(() => {
    if (activeJob && (activeJob.status === 'generating' || activeJob.status === 'pending')) {
      const timer = setInterval(async () => {
        try {
          const { job } = await apiService.getPresentationStatus(activeJob.id);
          setActiveJob(job);
          if (job.status === 'completed' || job.status === 'failed') {
            clearInterval(timer);
            setIsCreating(false);
            setFakeProgress(job.status === 'completed' ? 100 : 0);
            loadHistory();
          }
        } catch (e) { console.error(e); }
      }, 2000);
      setPollTimer(timer);
      return () => clearInterval(timer);
    }
  }, [activeJob?.id, activeJob?.status]);

  // Fake progress bar
  useEffect(() => {
    if (!isCreating) return;
    const tick = setInterval(() => {
      setFakeProgress(p => {
        if (p >= 90) { clearInterval(tick); return p; }
        return p + Math.random() * 4;
      });
    }, 500);
    return () => clearInterval(tick);
  }, [isCreating]);

  // ── Handlers ───────────────────────────────────────────────────────────────

  const handleGenerateOutline = async () => {
    if (!prompt.trim()) { setError('Please describe your presentation'); return; }
    setIsGeneratingOutline(true);
    setError('');
    try {
      const data = await apiService.generatePresentationOutline({
        prompt: prompt.trim(),
        slide_count: slideCount,
        theme: selectedTheme,
        document_ids: selectedDocIds.length > 0 ? selectedDocIds : undefined,
      });
      setOutlineText(data.outline);
      setOutlineSuggestions(data.suggestions);
      setShowOutlinePreview(true);
      setTimeout(() => outlineRef.current?.focus(), 100);
    } catch (err: any) {
      setError(err.message || 'Failed to generate outline');
    } finally {
      setIsGeneratingOutline(false);
    }
  };

  const handleCreate = async () => {
    // For Gini Pro with outline preview: use the refined outline as the Gamma seed
    const finalPrompt = (qualityTier === 'gini_pro' && showOutlinePreview)
      ? outlineText.trim()
      : prompt.trim();

    if (!finalPrompt) { setError('Please describe your presentation'); return; }
    setIsCreating(true);
    setShowOutlinePreview(false);
    setError('');
    setFakeProgress(0);

    try {
      const { job } = await apiService.createPresentation({
        prompt: finalPrompt,
        slide_count: slideCount,
        theme: selectedTheme,
        quality_tier: qualityTier,
        document_ids: selectedDocIds.length > 0 ? selectedDocIds : undefined,
      });
      setActiveJob(job);
    } catch (err: any) {
      setIsCreating(false);
      setError(err.message || 'Failed to create presentation');
    }
  };

  const handleDownload = async (job: PresentationJob) => {
    // Gini Pro: open Gamma export URL directly in a new tab
    if (job.quality_tier === 'gini_pro' && job.export_url) {
      window.open(job.export_url, '_blank');
      return;
    }

    try {
      const result = await apiService.downloadPresentation(job.id);

      if ('blob' in result) {
        // Pro tier: binary stream from backend
        const blobUrl = URL.createObjectURL(result.blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = result.filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(blobUrl);
      } else if (result.download_url) {
        // Fallback: URL-based download (remote storage / Gamma)
        const a = document.createElement('a');
        a.href = result.download_url;
        a.download = `${result.title || 'presentation'}.pptx`;
        a.target = '_blank';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch (err: any) {
      console.error('Download error:', err);
      setError(err.message || 'Download failed. Please try again.');
    }
  };

  const handleDelete = async (jobId: number) => {
    try {
      await apiService.deletePresentation(jobId);
      setHistory(p => p.filter(j => j.id !== jobId));
      if (activeJob?.id === jobId) setActiveJob(null);
    } catch (e) { console.error(e); }
  };

  const handleReset = () => {
    setPrompt('');
    setActiveJob(null);
    setError('');
    setFakeProgress(0);
    setSelectedDocIds([]);
    setShowOutlinePreview(false);
    setOutlineText('');
    setOutlineSuggestions([]);
    textareaRef.current?.focus();
  };

  const handleDocUpload = async (file: File) => {
    try {
      const doc = await apiService.uploadDocument(file);
      setUploadedDocs(prev => [...prev, doc]);
    } catch (e) { console.error(e); }
  };

  const toggleDocSelection = (docId: number) => {
    setSelectedDocIds(prev =>
      prev.includes(docId) ? prev.filter(id => id !== docId) : [...prev, docId]
    );
  };

  const canUseTier = (tier: PresentationQualityTier) => {
    if (user?.is_superuser) return true;
    return assignedTiers.includes(tier);
  };

  // ── Auth guards ──────────────────────────────────────────────────────────
  if (!isAuthenticated) return <LoginPage />;

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user?.is_superuser && !user?.has_presentation_creator) {
    return (
      <div className="min-h-[100dvh] bg-background flex items-center justify-center p-6">
        <div className="bg-card border border-border rounded-2xl shadow-xl p-8 max-w-md text-center">
          <div className="w-14 h-14 rounded-2xl bg-destructive/10 flex items-center justify-center mx-auto mb-4">
            <ShieldX className="w-7 h-7 text-destructive" />
          </div>
          <h1 className="text-xl font-bold mb-2">Access Denied</h1>
          <p className="text-sm text-muted-foreground mb-6">
            You don't have permission to access the Presentation Creator. Contact your administrator to request access.
          </p>
          <button onClick={() => navigate('/')}
            className="px-6 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 transition-opacity">
            Return to Chat
          </button>
        </div>
      </div>
    );
  }

  const tierInfo = TIER_META[qualityTier] || TIER_META.pro;

  // ── Main render ──────────────────────────────────────────────────────────
  return (
    <div className="min-h-[100dvh] bg-background flex flex-col">

      {/* ── Header ── */}
      <header className="h-14 flex items-center px-4 sm:px-6 gap-3 bg-background/95 backdrop-blur-sm border-b border-border/60 sticky top-0 z-30 header-gradient-line">
        <button onClick={() => navigate('/')}
          className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-muted transition-all hover:scale-105 active:scale-95 shrink-0">
          <ArrowLeft className="w-4 h-4" />
        </button>

        <button onClick={() => setSidebarOpen(!sidebarOpen)}
          className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-muted transition-all lg:hidden shrink-0">
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 flex items-center justify-center shadow-sm shadow-orange-500/25 shrink-0">
            <Presentation className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold tracking-tight truncate">Presentation Studio</h1>
            <p className="text-[10px] text-muted-foreground hidden sm:block">AI-powered multi-model presentation creator</p>
          </div>
        </div>

        {/* Engine Status Badges */}
        <div className="hidden sm:flex items-center gap-1.5">
          {accessInfo?.engines.gpt && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
              GPT
            </span>
          )}
          {accessInfo?.engines.claude && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">
              Claude
            </span>
          )}
          {accessInfo?.engines.gamma && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/10 text-violet-600 border border-violet-500/20">
              Gamma
            </span>
          )}
        </div>

        <button
          onClick={() => setShowHistory(!showHistory)}
          className={cn(
            'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-all border',
            showHistory
              ? 'bg-primary/10 text-primary border-primary/30'
              : 'bg-muted/60 text-muted-foreground border-border/50 hover:text-foreground'
          )}
        >
          <History className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">History</span>
          {history.length > 0 && (
            <span className={cn('text-[10px] px-1.5 py-0.5 rounded-full font-bold',
              showHistory ? 'bg-primary text-primary-foreground' : 'bg-muted-foreground/30 text-foreground'
            )}>{history.length}</span>
          )}
        </button>
      </header>

      {/* ── Body: Sidebar + Canvas ── */}
      <div className="flex-1 flex overflow-hidden">

        {/* ── LEFT SIDEBAR ── */}
        <aside className={cn(
          'border-r border-border/60 bg-muted/20 flex-shrink-0 transition-all duration-300 overflow-y-auto scrollbar-thin',
          'w-80 lg:w-[320px]',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full absolute lg:relative lg:translate-x-0',
          'z-20 h-[calc(100dvh-3.5rem)]'
        )}>
          <div className="p-4 space-y-5">

            {/* ── Quality Tier ── */}
            <div>
              <label className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-2.5">
                <Crown className="w-3 h-3" /> Quality Tier
              </label>
              <div className="space-y-2">
                {(Object.entries(TIER_META) as [PresentationQualityTier, typeof TIER_META['pro']][]).map(([tier, meta]) => {
                  const Icon = meta.icon;
                  const active = qualityTier === tier;
                  const allowed = canUseTier(tier);
                  return (
                    <button
                      key={tier}
                      onClick={() => allowed && setQualityTier(tier)}
                      disabled={!allowed}
                      className={cn(
                        'relative w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all group',
                        !allowed
                          ? 'opacity-30 cursor-not-allowed bg-muted/20 border-border/30'
                          : active
                            ? `${meta.bg} ${meta.border} shadow-sm`
                            : 'bg-background border-border/40 hover:border-border hover:bg-muted/30 hover:shadow-sm'
                      )}
                    >
                      <div className={cn(
                        'w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-all',
                        active
                          ? `bg-gradient-to-br ${meta.gradient} shadow-sm`
                          : 'bg-muted/60 group-hover:bg-muted'
                      )}>
                        <Icon className={cn('w-4 h-4', active ? 'text-white' : 'text-muted-foreground')} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={cn('text-sm font-semibold', active ? meta.color : 'text-foreground')}>
                            {meta.label}
                          </span>
                          {meta.badge && (
                            <span className={cn('text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase',
                              active ? `${meta.bg} ${meta.color}` : 'bg-muted text-muted-foreground'
                            )}>
                              {meta.badge}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground leading-tight mt-0.5">{meta.desc}</p>
                      </div>
                      {active && <Check className={cn('w-4 h-4 shrink-0', meta.color)} />}
                      {!allowed && (
                        <span className="absolute top-1 right-1 text-[8px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">Locked</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ── Slide Count ── */}
            <div>
              <label className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-2.5">
                <Hash className="w-3 h-3" /> Slides
              </label>
              <div className="flex flex-wrap gap-1.5">
                {SLIDE_COUNT_OPTIONS.map(n => (
                  <button
                    key={n}
                    onClick={() => setSlideCount(n)}
                    className={cn(
                      'px-3.5 py-2 rounded-lg border text-sm font-medium transition-all',
                      slideCount === n
                        ? 'bg-primary/10 text-primary border-primary/30 shadow-sm'
                        : 'bg-background text-muted-foreground border-border/40 hover:border-border hover:text-foreground'
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {/* ── Theme ── */}
            {accessInfo?.themes && accessInfo.themes.length > 0 && (
              <div>
                <button
                  onClick={() => setShowThemes(!showThemes)}
                  className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground uppercase tracking-widest w-full mb-2.5"
                >
                  <Palette className="w-3 h-3" />
                  Theme
                  {selectedTheme && <span className="text-primary capitalize font-semibold normal-case text-xs ml-1">{selectedTheme}</span>}
                  <ChevronDown className={cn('w-3 h-3 ml-auto transition-transform', showThemes && 'rotate-180')} />
                </button>
                {showThemes && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      onClick={() => setSelectedTheme('')}
                      className={cn(
                        'px-3 py-1.5 rounded-lg border text-xs font-medium transition-all',
                        !selectedTheme
                          ? 'bg-primary/10 text-primary border-primary/30 shadow-sm'
                          : 'bg-background text-muted-foreground border-border/40 hover:border-border hover:text-foreground'
                      )}
                    >
                      Auto
                    </button>
                    {accessInfo.themes.map(t => (
                      <button
                        key={t.id}
                        onClick={() => setSelectedTheme(t.id)}
                        className={cn(
                          'flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-all',
                          selectedTheme === t.id
                            ? 'bg-primary/10 text-primary border-primary/30 shadow-sm'
                            : 'bg-background text-muted-foreground border-border/40 hover:border-border hover:text-foreground'
                        )}
                      >
                        {t.preview_colors && (
                          <div className="flex gap-0.5">
                            {t.preview_colors.slice(0, 3).map((c, i) => (
                              <div key={i} className="w-2 h-2 rounded-full" style={{ backgroundColor: c }} />
                            ))}
                          </div>
                        )}
                        <span className="capitalize">{t.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ── Document Upload ── */}
            <div>
              <label className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-2.5">
                <Upload className="w-3 h-3" /> Reference Docs
              </label>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 border-dashed border-border/60 text-xs text-muted-foreground hover:border-primary/40 hover:text-primary hover:bg-primary/5 transition-all"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload document (optional)
              </button>
              <input ref={fileInputRef} type="file" className="hidden" accept=".pdf,.docx,.txt,.md"
                onChange={e => e.target.files?.[0] && handleDocUpload(e.target.files[0])}
              />

              {uploadedDocs.length > 0 && (
                <div className="mt-2 space-y-1">
                  {uploadedDocs.slice(0, 8).map(doc => (
                    <button
                      key={doc.id}
                      onClick={() => toggleDocSelection(doc.id)}
                      className={cn(
                        'w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-all text-xs',
                        selectedDocIds.includes(doc.id)
                          ? 'bg-primary/10 border-primary/30'
                          : 'bg-background border-border/40 hover:border-border'
                      )}
                    >
                      <FileText className="w-3 h-3 shrink-0 text-muted-foreground" />
                      <span className="truncate flex-1">{doc.original_filename}</span>
                      {selectedDocIds.includes(doc.id) && <Check className="w-3 h-3 text-primary shrink-0" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* ── How it Works ── */}
            <div className="pt-3 border-t border-border/40">
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-3">How it works</p>
              <div className="space-y-3">
                <div className="flex items-start gap-2.5">
                  <div className="w-6 h-6 rounded-md bg-blue-500/10 flex items-center justify-center shrink-0 mt-0.5">
                    <Brain className="w-3 h-3 text-blue-500" />
                  </div>
                  <div>
                    <span className="text-[11px] font-semibold text-foreground">AI Content</span>
                    <p className="text-[10px] text-muted-foreground leading-relaxed">
                      GPT & Claude generate structured content for your topic.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <div className="w-6 h-6 rounded-md bg-violet-500/10 flex items-center justify-center shrink-0 mt-0.5">
                    <Sparkles className="w-3 h-3 text-violet-500" />
                  </div>
                  <div>
                    <span className="text-[11px] font-semibold text-foreground">Smart Design</span>
                    <p className="text-[10px] text-muted-foreground leading-relaxed">
                      Professional themes with intelligent layouts.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <div className="w-6 h-6 rounded-md bg-orange-500/10 flex items-center justify-center shrink-0 mt-0.5">
                    <Layers className="w-3 h-3 text-orange-500" />
                  </div>
                  <div>
                    <span className="text-[11px] font-semibold text-foreground">Export Ready</span>
                    <p className="text-[10px] text-muted-foreground leading-relaxed">
                      Download as PPTX or view in Gamma.
                    </p>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </aside>

        {/* ── MAIN CANVAS ── */}
        <main className="flex-1 flex flex-col min-w-0 overflow-y-auto">
          <div className="flex-1 flex flex-col max-w-3xl mx-auto w-full px-4 sm:px-8 py-6 sm:py-10">

            {/* ── Active job: Completed ── */}
            {activeJob?.status === 'completed' && (
              <div className="bg-card border border-emerald-500/30 rounded-2xl overflow-hidden animate-slide-up mb-6">
                <div className="flex items-center gap-3 px-5 py-4 bg-emerald-500/8 border-b border-emerald-500/20">
                  <div className="w-8 h-8 rounded-full bg-emerald-500/15 flex items-center justify-center shrink-0">
                    <Check className="w-4 h-4 text-emerald-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">Presentation ready!</p>
                    <p className="text-xs text-muted-foreground">
                      {activeJob.actual_slide_count} slides • {activeJob.models_used?.join(' + ') || (activeJob.quality_tier === 'gini_pro' ? 'Gini Pro' : 'Pro')}
                    </p>
                  </div>
                </div>
                <div className="p-5">
                  <div className="flex items-center gap-4 p-3 rounded-xl bg-muted/30 border border-border/40 mb-4">
                    <div className="w-10 h-10 rounded-xl border border-orange-500/30 bg-orange-500/10 flex items-center justify-center shrink-0">
                      <Presentation className="w-5 h-5 text-orange-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{activeJob.title}</p>
                      <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground">
                        <span>{activeJob.quality_tier === 'gini_pro' ? 'Gini Pro' : 'Pro'} tier</span>
                        {activeJob.pptx_theme && <><span>·</span><span>{activeJob.pptx_theme} theme</span></>}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {(activeJob.quality_tier !== 'gini_pro' || activeJob.export_url) && (
                      <button
                        onClick={() => handleDownload(activeJob)}
                        className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-emerald-500 text-white font-semibold text-sm hover:bg-emerald-600 transition-colors shadow-sm shadow-emerald-500/25"
                      >
                        <Download className="w-4 h-4" />
                        Download PPTX
                      </button>
                    )}
                    {activeJob.gamma_url && (
                      <a href={activeJob.gamma_url} target="_blank" rel="noreferrer"
                        className="px-4 py-2.5 rounded-xl border border-violet-500/30 bg-violet-500/10 text-violet-600 text-sm font-medium hover:bg-violet-500/20 transition-colors flex items-center gap-2">
                        <Eye className="w-4 h-4" />
                        View in Gamma
                      </a>
                    )}
                    <button
                      onClick={handleReset}
                      className="px-4 py-2.5 rounded-xl border border-border bg-muted/40 text-muted-foreground text-sm font-medium hover:text-foreground transition-colors"
                    >
                      New
                    </button>
                  </div>
                </div>

                {activeJob.style_suggestions && activeJob.style_suggestions.length > 0 && (
                  <div className="px-5 pb-5">
                    <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-2">AI Styling Tips</p>
                    <div className="flex flex-wrap gap-2">
                      {activeJob.style_suggestions.map((s, i) => (
                        <span key={i} className="text-xs px-2.5 py-1 rounded-lg bg-muted/50 text-muted-foreground border border-border/40">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── Active job: Failed ── */}
            {activeJob?.status === 'failed' && (
              <div className="bg-card border border-destructive/30 rounded-2xl overflow-hidden animate-slide-up mb-6">
                <div className="flex items-center gap-3 px-5 py-4 bg-destructive/8 border-b border-destructive/20">
                  <div className="w-8 h-8 rounded-full bg-destructive/15 flex items-center justify-center shrink-0">
                    <AlertCircle className="w-4 h-4 text-destructive" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-destructive">Generation failed</p>
                    <p className="text-xs text-muted-foreground">{activeJob.error_message || 'An unexpected error occurred'}</p>
                  </div>
                  <button onClick={handleReset}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-border bg-muted/40 text-muted-foreground hover:text-foreground transition-colors">
                    <RotateCcw className="w-3.5 h-3.5" /> Retry
                  </button>
                </div>
              </div>
            )}

            {/* ── Generating state ── */}
            {isCreating && activeJob?.status !== 'completed' && activeJob?.status !== 'failed' && (
              <div className="bg-card border border-border/60 rounded-2xl overflow-hidden animate-slide-up mb-6">
                <div className="p-8 text-center space-y-5">
                  <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-orange-500/15 to-rose-500/15 flex items-center justify-center mx-auto">
                    <Loader2 className="w-7 h-7 animate-spin text-orange-500" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold mb-1">
                      {activeJob?.progress_stage || 'Initializing'} …
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {activeJob?.progress_detail || 'Setting up AI pipeline'}
                    </p>
                  </div>
                  <div className="space-y-1.5 max-w-sm mx-auto">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{qualityTier === 'gini_pro' ? 'Gini Pro' : 'Pro'} tier</span>
                      <span>{Math.round(fakeProgress)}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-orange-500 to-rose-500 transition-all duration-500"
                        style={{ width: `${fakeProgress}%` }}
                      />
                    </div>
                  </div>
                  {activeJob?.stages_log && activeJob.stages_log.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-2 mt-3">
                      {activeJob.stages_log.map((stage, i) => (
                        <span key={i} className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 font-medium">
                          ✓ {stage}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── Prompt / Outline Canvas ── */}
            {(!activeJob || activeJob.status === 'failed' || activeJob.status === 'completed') && !isCreating && (
              <div className="flex-1 flex flex-col">

                {/* ═══════════════════════════════════════════════════════════
                    OUTLINE PREVIEW STATE (Gini Pro only)
                ═══════════════════════════════════════════════════════════ */}
                {showOutlinePreview ? (
                  <>
                    {/* Header */}
                    <div className="flex items-center gap-3 mb-5">
                      <button
                        onClick={() => setShowOutlinePreview(false)}
                        className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors shrink-0"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        Back
                      </button>
                      <div className="flex-1 min-w-0">
                        <h2 className="text-lg font-bold tracking-tight">AI-Generated Outline</h2>
                        <p className="text-sm text-muted-foreground">Review and refine before sending to Gamma</p>
                      </div>
                      <button
                        onClick={handleGenerateOutline}
                        disabled={isGeneratingOutline}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-border bg-muted/40 hover:bg-muted transition-colors text-muted-foreground hover:text-foreground disabled:opacity-50"
                      >
                        <RotateCcw className={cn('w-3.5 h-3.5', isGeneratingOutline && 'animate-spin')} />
                        Regenerate
                      </button>
                    </div>

                    {/* Editable outline */}
                    <div className="bg-card border border-violet-500/30 rounded-2xl overflow-hidden shadow-sm flex-1 flex flex-col">
                      <div className="flex items-center gap-2 px-5 py-3 border-b border-border/40 bg-violet-500/5">
                        <PenLine className="w-3.5 h-3.5 text-violet-500" />
                        <span className="text-xs font-semibold text-violet-600">Editable Outline — {slideCount} slides</span>
                        <span className="ml-auto text-xs text-muted-foreground">{outlineText.length} chars</span>
                      </div>
                      <div className="flex-1 p-5">
                        <textarea
                          ref={outlineRef}
                          value={outlineText}
                          onChange={e => setOutlineText(e.target.value)}
                          className="w-full h-full min-h-[280px] bg-transparent text-sm font-mono placeholder:text-muted-foreground/50 resize-none focus:outline-none leading-relaxed"
                          placeholder="Outline will appear here…"
                        />
                      </div>
                    </div>

                    {/* AI Suggestions */}
                    {outlineSuggestions.length > 0 && (
                      <div className="mt-4">
                        <p className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-2.5">
                          <Sparkles className="w-3 h-3 text-violet-500" />
                          AI Suggestions — click to add a slide
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {outlineSuggestions.map((s, i) => (
                            <button
                              key={i}
                              onClick={() => setOutlineText(prev =>
                                prev + `\n\n## New Slide: ${s}`
                              )}
                              className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-violet-500/30 bg-violet-500/5 text-violet-600 hover:bg-violet-500/15 transition-all hover:scale-[1.02] active:scale-[0.98]"
                            >
                              <span className="font-bold text-sm leading-none">+</span>
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Error */}
                    {error && (
                      <div className="flex items-center gap-3 p-3 mt-4 rounded-xl bg-destructive/8 border border-destructive/25 text-destructive text-sm">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{error}</span>
                        <button onClick={() => setError('')} className="ml-auto"><X className="w-3.5 h-3.5" /></button>
                      </div>
                    )}

                    {/* Create with Gamma button */}
                    <button
                      onClick={handleCreate}
                      disabled={!outlineText.trim() || isCreating}
                      className={cn(
                        'mt-5 w-full flex items-center justify-center gap-2.5 py-4 rounded-2xl font-semibold text-sm transition-all',
                        outlineText.trim()
                          ? 'bg-gradient-to-r from-violet-500 to-purple-600 text-white hover:opacity-90 shadow-lg hover:shadow-xl hover:scale-[1.01] active:scale-[0.99]'
                          : 'bg-muted text-muted-foreground cursor-not-allowed'
                      )}
                    >
                      <Sparkles className="w-4 h-4" />
                      Create with Gamma
                      <span className="text-xs opacity-80 ml-1">• Gini Pro</span>
                    </button>
                  </>

                ) : (
                  /* ═══════════════════════════════════════════════════════
                     PROMPT INPUT STATE (default)
                  ═══════════════════════════════════════════════════════ */
                  <>
                    {/* Canvas header */}
                    <div className="mb-6">
                      <h2 className="text-lg font-bold tracking-tight mb-1">Create a Presentation</h2>
                      <p className="text-sm text-muted-foreground">
                        {qualityTier === 'gini_pro'
                          ? 'Describe your topic — AI will craft a structured outline for you to review before Gamma builds the final presentation.'
                          : 'Describe your topic, and our AI will generate a professional presentation.'
                        }
                      </p>
                    </div>

                    {/* Prompt card */}
                    <div className="bg-card border border-border/60 rounded-2xl overflow-hidden shadow-sm flex-1 flex flex-col">
                      <div className="flex-1 p-5">
                        <textarea
                          ref={textareaRef}
                          value={prompt}
                          onChange={e => setPrompt(e.target.value)}
                          placeholder="E.g. Create a 10-slide investor pitch for a SaaS startup that helps restaurants manage deliveries. Include market size, business model, traction, and team slide..."
                          className="w-full h-full min-h-[200px] bg-transparent text-sm placeholder:text-muted-foreground/50 resize-none focus:outline-none leading-relaxed"
                          maxLength={4000}
                        />
                      </div>

                      {/* Prompt footer */}
                      <div className="flex items-center justify-between px-5 py-3 border-t border-border/40 bg-muted/20">
                        <div className="flex items-center gap-3 text-xs text-muted-foreground">
                          <span>{prompt.length} / 4,000</span>
                          {selectedDocIds.length > 0 && (
                            <span className="flex items-center gap-1 text-primary">
                              <FileText className="w-3 h-3" /> {selectedDocIds.length} doc{selectedDocIds.length > 1 ? 's' : ''} attached
                            </span>
                          )}
                        </div>
                        {prompt.length > 0 && (
                          <button onClick={() => setPrompt('')} className="text-xs text-muted-foreground hover:text-foreground transition-colors">
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Error */}
                    {error && (
                      <div className="flex items-center gap-3 p-3 mt-4 rounded-xl bg-destructive/8 border border-destructive/25 text-destructive text-sm">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{error}</span>
                        <button onClick={() => setError('')} className="ml-auto"><X className="w-3.5 h-3.5" /></button>
                      </div>
                    )}

                    {/* Create / Generate Outline button */}
                    <button
                      onClick={qualityTier === 'gini_pro' ? handleGenerateOutline : handleCreate}
                      disabled={!prompt.trim() || isCreating || isGeneratingOutline}
                      className={cn(
                        'mt-5 w-full flex items-center justify-center gap-2.5 py-4 rounded-2xl font-semibold text-sm transition-all',
                        prompt.trim()
                          ? `bg-gradient-to-r ${tierInfo.gradient} text-white hover:opacity-90 shadow-lg hover:shadow-xl hover:scale-[1.01] active:scale-[0.99]`
                          : 'bg-muted text-muted-foreground cursor-not-allowed'
                      )}
                    >
                      {isGeneratingOutline ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Generating Outline…
                        </>
                      ) : qualityTier === 'gini_pro' ? (
                        <>
                          <Sparkles className="w-4 h-4" />
                          Generate Outline
                          <span className="text-xs opacity-80 ml-1">• Gini Pro</span>
                        </>
                      ) : (
                        <>
                          <Wand2 className="w-4 h-4" />
                          Create Presentation
                          <span className="text-xs opacity-80 ml-1">• {tierInfo.label}</span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            )}

            {/* ── History panel ── */}
            {showHistory && (
              <div className="bg-card border border-border/60 rounded-2xl overflow-hidden animate-slide-up mt-6">
                <div className="flex items-center justify-between px-5 py-4 border-b border-border/40">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm font-semibold">Recent Presentations</span>
                    {history.length > 0 && (
                      <span className="text-xs px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">{history.length}</span>
                    )}
                  </div>
                  <button onClick={loadHistory} className="w-7 h-7 rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground">
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {history.length === 0 ? (
                  <div className="py-12 text-center">
                    <Presentation className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">No presentations yet</p>
                  </div>
                ) : (
                  <div className="divide-y divide-border/40 max-h-[420px] overflow-y-auto scrollbar-thin">
                    {history.map(job => {
                      const tier = TIER_META[job.quality_tier as PresentationQualityTier] || TIER_META.pro;
                      const sc = STATUS_COLORS[job.status] || STATUS_COLORS.pending;
                      return (
                        <div key={job.id} className="flex items-center gap-3 px-5 py-3.5 hover:bg-muted/30 transition-colors group">
                          <div className={cn('w-9 h-9 rounded-xl border flex items-center justify-center shrink-0', tier.bg, tier.border)}>
                            <tier.icon className={cn('w-4 h-4', tier.color)} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">{job.title || 'Untitled'}</p>
                            <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground">
                              <span>{job.actual_slide_count || job.slide_count} slides</span>
                              <span>·</span>
                              <span>
                                {new Date(job.created_at).toLocaleDateString(undefined, {
                                  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                                })}
                              </span>
                            </div>
                          </div>
                          <span className={cn('text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0', sc.bg, sc.text)}>
                            {job.status}
                          </span>
                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                            {job.status === 'completed' && (
                              <button onClick={() => handleDownload(job)}
                                className="w-7 h-7 rounded-lg hover:bg-emerald-500/10 hover:text-emerald-600 text-muted-foreground flex items-center justify-center transition-colors">
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button onClick={() => handleDelete(job.id)}
                              className="w-7 h-7 rounded-lg hover:bg-destructive/10 hover:text-destructive text-muted-foreground flex items-center justify-center transition-colors">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

          </div>
        </main>
      </div>
    </div>
  );
}
