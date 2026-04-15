import { useState, useEffect } from 'react';
import { useAuthStore } from '@/hooks/useAuthStore';
import { apiService } from '@/lib/api';
import {
  UserPlus, Users, Settings, CheckCircle, Check, X, Search,
  ToggleLeft, ToggleRight, Trash2, Edit2, Key, Shield,
  RefreshCw, Eye, EyeOff, Upload, AlertTriangle,
  DollarSign, Clock, FileText, Info, Sparkles, Cloud,
} from 'lucide-react';
import { LogsViewer } from '../admin/LogsViewer';
import { UsageAnalytics } from '../admin/UsageAnalytics';
import { ModelQuotaBar } from '../chat/ModelQuotaBar';
import type { LLMProvider, ProviderType, ApiKeyProviderStatus } from '@/types/chat';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface UserRow {
  id: number;
  username: string;
  email: string;
  role: 'admin' | 'user';
  ad_id: string | null;
  is_active: boolean;
  date_joined: string;
  llm_permissions: string[];
  model_quotas?: ModelQuota[];
  session_quota_minutes?: number | null;
  session_used_seconds?: number;
  session_remaining_seconds?: number | null;
  session_started_at?: string | null;
  cost_quota_usd?: string | null;
  cost_used_usd?: string;
  has_document_converter?: boolean;
  has_presentation_creator?: boolean;
  presentation_quality_tiers?: string[];
  cloud_role?: 'none' | 'cloud_admin' | 'cloud_operator' | 'cloud_viewer';
}

interface ModelQuota {
  provider_id: number;
  provider_name: string;
  provider_display_name: string;
  quota_minutes: number | null;
  used_seconds: number;
  remaining_seconds: number | null;
  is_active: boolean;
}

interface AdUser {
  ad_id: string | null;
  email: string | null;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  department: string | null;
  job_title: string | null;
  location: string | null;
  upn: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const PROVIDER_TYPES: { value: ProviderType; label: string }[] = [
  { value: 'azure_openai', label: 'Azure OpenAI' },
  { value: 'azure_ai_foundry', label: 'Azure AI Foundry' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'google', label: 'Google Gemini' },
  { value: 'anthropic', label: 'Anthropic Claude' },
  { value: 'groq', label: 'Groq' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'mistral', label: 'Mistral AI' },
  { value: 'cohere', label: 'Cohere' },
  { value: 'xai', label: 'xAI (Grok)' },
  { value: 'perplexity', label: 'Perplexity' },
  { value: 'together', label: 'Together AI' },
  { value: 'ollama', label: 'Ollama (Local)' },
  { value: 'huggingface', label: 'HuggingFace' },
  { value: 'custom', label: 'Custom / OpenAI-compatible' },
];

const PROVIDER_KEY_HINTS: Record<string, string> = {
  azure_openai: 'AZURE_OPENAI_API_KEY',
  azure_ai_foundry: 'AZURE_OPENAI_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GEMINI_API_KEY',
  anthropic: 'CLAUDE_API_KEY',
  groq: 'GROQ_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  mistral: 'MISTRAL_API_KEY',
  cohere: 'COHERE_API_KEY',
  xai: 'XAI_API_KEY',
  perplexity: 'PERPLEXITY_API_KEY',
  together: 'TOGETHER_API_KEY',
  huggingface: 'HUGGINGFACE_API_KEY',
};

// ---------------------------------------------------------------------------
// Provider-specific form field configuration
// Each provider shows only the fields the admin actually needs to fill in.
// ---------------------------------------------------------------------------
interface ProviderFieldConfig {
  endpointLabel: string;
  endpointPlaceholder: string;
  endpointHelp?: string;
  endpointRequired: boolean;
  modelLabel: string;
  modelPlaceholder: string;
  modelHelp?: string;
  showApiVersion: boolean;
  apiVersionDefault?: string;
  showApiKey: boolean;
  quickStartSteps: string[];   // step-by-step hint for the admin
}

const PROVIDER_FIELD_CONFIGS: Record<string, ProviderFieldConfig> = {
  azure_ai_foundry: {
    endpointLabel: 'Endpoint',
    endpointPlaceholder: 'https://your-resource.cognitiveservices.azure.com/',
    endpointHelp: 'Copy from Azure AI Foundry → your model → Endpoint. Just the base URL — we auto-build the full path. Or paste the full Target URI.',
    endpointRequired: true,
    modelLabel: 'Deployment name',
    modelPlaceholder: 'gpt-5.2-chat',
    modelHelp: 'The deployment name from Azure portal (same as model name in most cases).',
    showApiVersion: true,
    apiVersionDefault: '2024-12-01-preview',
    showApiKey: true,
    quickStartSteps: [
      'Go to Azure AI Foundry portal → your model deployment',
      'Copy the Endpoint URL (base URL)',
      'Copy the Deployment name',
      'Copy the API key (Key 1 or Key 2)',
      'Copy the API version',
    ],
  },
  azure_openai: {
    endpointLabel: 'Endpoint',
    endpointPlaceholder: 'https://your-resource.openai.azure.com/',
    endpointHelp: 'Azure OpenAI resource endpoint URL.',
    endpointRequired: true,
    modelLabel: 'Deployment name',
    modelPlaceholder: 'gpt-4o',
    modelHelp: 'Your Azure OpenAI deployment name.',
    showApiVersion: true,
    apiVersionDefault: '2024-06-01',
    showApiKey: true,
    quickStartSteps: [
      'Go to Azure Portal → Azure OpenAI → your resource',
      'Copy the Endpoint from Keys and Endpoint',
      'Copy the Deployment name from Model Deployments',
      'Copy Key 1 or Key 2',
    ],
  },
  openai: {
    endpointLabel: 'API base URL',
    endpointPlaceholder: 'https://api.openai.com (default if blank)',
    endpointHelp: 'Leave blank for standard OpenAI API.',
    endpointRequired: false,
    modelLabel: 'Model name',
    modelPlaceholder: 'gpt-4o',
    modelHelp: 'Model ID from OpenAI (e.g. gpt-4o, gpt-4o-mini, o1-preview).',
    showApiVersion: false,
    showApiKey: true,
    quickStartSteps: [
      'Go to platform.openai.com → API Keys',
      'Create a new secret key and paste it below',
      'Enter the model name (e.g. gpt-4o)',
    ],
  },
  anthropic: {
    endpointLabel: 'API base URL',
    endpointPlaceholder: 'https://api.anthropic.com (default if blank)',
    endpointHelp: 'Leave blank for standard Anthropic API.',
    endpointRequired: false,
    modelLabel: 'Model name',
    modelPlaceholder: 'claude-sonnet-4-5-20250929',
    modelHelp: 'Model ID from Anthropic (e.g. claude-sonnet-4-5-20250929, claude-haiku-3-5-20241022).',
    showApiVersion: false,
    showApiKey: true,
    quickStartSteps: [
      'Go to console.anthropic.com → API Keys',
      'Create a key and paste it below',
      'Enter the model name',
    ],
  },
  google: {
    endpointLabel: 'API base URL',
    endpointPlaceholder: 'https://generativelanguage.googleapis.com (default if blank)',
    endpointHelp: 'Leave blank for standard Google AI API.',
    endpointRequired: false,
    modelLabel: 'Model name',
    modelPlaceholder: 'gemini-2.5-flash',
    modelHelp: 'Model ID from Google AI Studio (e.g. gemini-2.5-flash, gemini-2.5-pro).',
    showApiVersion: false,
    showApiKey: true,
    quickStartSteps: [
      'Go to aistudio.google.com → Get API key',
      'Create or copy your API key',
      'Enter the model name (e.g. gemini-2.5-flash)',
    ],
  },
  ollama: {
    endpointLabel: 'Ollama server URL',
    endpointPlaceholder: 'http://localhost:11434 (default if blank)',
    endpointHelp: 'Leave blank for local Ollama on default port.',
    endpointRequired: false,
    modelLabel: 'Model name',
    modelPlaceholder: 'llama3.2',
    modelHelp: 'Run "ollama list" to see available models.',
    showApiVersion: false,
    showApiKey: false,
    quickStartSteps: [
      'Install Ollama and pull a model: ollama pull llama3.2',
      'Enter the model name below',
    ],
  },
  huggingface: {
    endpointLabel: 'Inference endpoint URL',
    endpointPlaceholder: 'https://router.huggingface.co (default if blank)',
    endpointHelp: 'Leave blank for HuggingFace Inference Router.',
    endpointRequired: false,
    modelLabel: 'Model ID',
    modelPlaceholder: 'meta-llama/Llama-3.1-8B-Instruct',
    modelHelp: 'Full model ID from HuggingFace (namespace/model).',
    showApiVersion: false,
    showApiKey: true,
    quickStartSteps: [
      'Go to huggingface.co → Settings → Access Tokens',
      'Create or copy your token',
      'Enter the full model ID (e.g. meta-llama/Llama-3.1-8B-Instruct)',
    ],
  },
};

// ---------------------------------------------------------------------------
// Provider visual identity — colors & initials for avatars
// ---------------------------------------------------------------------------
const PROVIDER_ACCENT_COLORS: Record<string, string> = {
  azure_openai:     '#3b82f6',
  azure_ai_foundry: '#0ea5e9',
  openai:           '#10b981',
  anthropic:        '#f97316',
  google:           '#ef4444',
  groq:             '#8b5cf6',
  deepseek:         '#6366f1',
  mistral:          '#f59e0b',
  cohere:           '#ec4899',
  xai:              '#71717a',
  perplexity:       '#14b8a6',
  together:         '#06b6d4',
  ollama:           '#a855f7',
  huggingface:      '#eab308',
  custom:           '#94a3b8',
};

const PROVIDER_INITIALS: Record<string, string> = {
  azure_openai:     'AZ',
  azure_ai_foundry: 'AF',
  openai:           'AI',
  anthropic:        'AN',
  google:           'GG',
  groq:             'GQ',
  deepseek:         'DS',
  mistral:          'MS',
  cohere:           'CO',
  xai:              'XAI',
  perplexity:       'PP',
  together:         'TO',
  ollama:           'OL',
  huggingface:      'HF',
  custom:           '?',
};

// Default config for any provider not explicitly listed
const DEFAULT_FIELD_CONFIG: ProviderFieldConfig = {
  endpointLabel: 'API endpoint',
  endpointPlaceholder: 'https://api.provider.com/v1',
  endpointHelp: 'Base URL for the OpenAI-compatible API.',
  endpointRequired: false,
  modelLabel: 'Model name',
  modelPlaceholder: 'model-name',
  showApiVersion: false,
  showApiKey: true,
  quickStartSteps: [
    'Enter the API endpoint URL',
    'Enter the model name',
    'Paste your API key',
  ],
};

const formatDuration = (seconds?: number | null) => {
  if (seconds === null || seconds === undefined) return '—';
  const t = Math.max(0, Math.floor(seconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${t % 60}s`;
};

const formatQuotaMinutes = (mins?: number | null) => {
  if (!mins || mins <= 0) return 'Unlimited';
  const d = Math.floor(mins / 1440);
  const remaining = mins % 1440;
  const h = Math.floor(remaining / 60);
  const m = remaining % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  return parts.join(' ') || 'Unlimited';
};

const parseQuotaParts = (daysStr: string, hoursStr: string, minsStr: string) => {
  const d = daysStr.trim() ? parseInt(daysStr, 10) : null;
  const h = hoursStr.trim() ? parseInt(hoursStr, 10) : null;
  const m = minsStr.trim() ? parseInt(minsStr, 10) : null;
  if ((d !== null && (isNaN(d) || d < 0)) || (h !== null && (isNaN(h) || h < 0)) || (m !== null && (isNaN(m) || m < 0)))
    return 'invalid' as const;
  if (d === null && h === null && m === null) return { totalMinutes: null };
  const total = (d || 0) * 1440 + (h || 0) * 60 + (m || 0);
  return { totalMinutes: total > 0 ? total : null };
};

const splitQuota = (mins?: number | null) => {
  if (!mins || mins <= 0) return { days: '', hours: '', minutes: '' };
  const d = Math.floor(mins / 1440);
  const remaining = mins % 1440;
  const h = Math.floor(remaining / 60);
  const m = remaining % 60;
  return {
    days: d > 0 ? d.toString() : '',
    hours: h > 0 ? h.toString() : '',
    minutes: m > 0 ? m.toString() : '',
  };
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
interface AdminPanelProps {
  isOpen?: boolean;
  onClose: () => void;
  variant?: 'modal' | 'page';
}

export function AdminPanel({ isOpen = false, onClose, variant = 'modal' }: AdminPanelProps) {
  const { user } = useAuthStore();
  const isModal = variant === 'modal';
  const isVisible = !isModal || isOpen;

  // --- Shared state ---
  const [users, setUsers] = useState<UserRow[]>([]);
  const [availableLLMs, setAvailableLLMs] = useState<LLMProvider[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [activeTab, setActiveTab] = useState<'users' | 'models' | 'usage' | 'logs'>('users');
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);

  // --- User Management (unified) ---
  const [showAddUser, setShowAddUser] = useState(false);
  const [expandedUserId, setExpandedUserId] = useState<number | null>(null);
  const [userFilter, setUserFilter] = useState('');

  // --- Add User ---
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<AdUser[]>([]);
  const [selectedAdUser, setSelectedAdUser] = useState<AdUser | null>(null);
  const [newRole, setNewRole] = useState<'admin' | 'user'>('user');
  const [selectedLLMs, setSelectedLLMs] = useState<string[]>([]);
  const [newSessionQuotaDays, setNewSessionQuotaDays] = useState('');
  const [newSessionQuotaHours, setNewSessionQuotaHours] = useState('');
  const [newSessionQuotaMinutes, setNewSessionQuotaMinutes] = useState('');
  const [newCostQuota, setNewCostQuota] = useState('');
  const [newDocConverter, setNewDocConverter] = useState(false);
  const [newPresentationCreator, setNewPresentationCreator] = useState(false);
  const [newPresentationTiers, setNewPresentationTiers] = useState<string[]>([]);
  const [newCloudRole, setNewCloudRole] = useState<'none' | 'cloud_admin' | 'cloud_operator' | 'cloud_viewer'>('none');
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchAvailable, setIsSearchAvailable] = useState(true);
  const [isAdding, setIsAdding] = useState(false);

  // --- Edit User ---
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const [editRole, setEditRole] = useState<'admin' | 'user'>('user');
  const [editLLMs, setEditLLMs] = useState<string[]>([]);
  const [editSessionD, setEditSessionD] = useState('');
  const [editSessionH, setEditSessionH] = useState('');
  const [editSessionM, setEditSessionM] = useState('');
  const [editCostQuota, setEditCostQuota] = useState('');
  const [editDocConverter, setEditDocConverter] = useState(false);
  const [editPresentationCreator, setEditPresentationCreator] = useState(false);
  const [editPresentationTiers, setEditPresentationTiers] = useState<string[]>([]);
  const [editCloudRole, setEditCloudRole] = useState<'none' | 'cloud_admin' | 'cloud_operator' | 'cloud_viewer'>('none');
  const [isSavingCloudRole, setIsSavingCloudRole] = useState(false);
  const [editModelQuotas, setEditModelQuotas] = useState<Record<number, string>>({});
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [isDeletingUser, setIsDeletingUser] = useState<number | null>(null);

  // --- Add LLM Provider ---
  const [llmForm, setLlmForm] = useState({
    name: '', display_name: '', model_name: '', provider_type: 'openai' as ProviderType,
    api_endpoint: '', api_version: '', api_key_env_var: '', api_key: '', max_tokens: '4096',
    temperature: '0.7', system_prompt: '', is_active: true,
    supports_code: true, supports_document_upload: false, supports_streaming: false,
    input_cost_per_1m: '0', output_cost_per_1m: '0',
  });
  const [isSavingLlm, setIsSavingLlm] = useState(false);
  const [showAddModel, setShowAddModel] = useState(false);
  const [expandedModelId, setExpandedModelId] = useState<number | null>(null);

  // --- API Key Management ---
  const [apiKeyProviders, setApiKeyProviders] = useState<ApiKeyProviderStatus[]>([]);
  const [encryptionAvailable, setEncryptionAvailable] = useState(false);
  const [isLoadingApiKeys, setIsLoadingApiKeys] = useState(false);
  const [apiKeyInputs, setApiKeyInputs] = useState<Record<number, string>>({});
  const [apiKeyVisibility, setApiKeyVisibility] = useState<Record<number, boolean>>({});
  const [settingKeyFor, setSettingKeyFor] = useState<number | null>(null);
  const [verifyingKeyFor, setVerifyingKeyFor] = useState<number | null>(null);
  const [deletingKeyFor, setDeletingKeyFor] = useState<number | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);

  // --- Model editing & filtering ---
  const [modelFilter, setModelFilter] = useState('');
  const [editingLlmId, setEditingLlmId] = useState<number | null>(null);
  const [llmEditForm, setLlmEditForm] = useState({
    display_name: '', model_name: '', api_endpoint: '', api_version: '',
    max_tokens: '4096', temperature: '0.7', system_prompt: '', is_active: true,
    supports_code: true, supports_document_upload: false,
    input_cost_per_1m: '0', output_cost_per_1m: '0',
  });
  const [isSavingLlmEdit, setIsSavingLlmEdit] = useState(false);

  // --- Gamma API Key ---
  const [gammaStatus, setGammaStatus] = useState<{
    configured: boolean; source: 'db' | 'env' | 'none'; key_preview: string;
    status: { available: boolean; message: string };
  } | null>(null);
  const [gammaKeyInput, setGammaKeyInput] = useState('');
  const [showGammaKey, setShowGammaKey] = useState(false);
  const [isSavingGammaKey, setIsSavingGammaKey] = useState(false);
  const [isDeletingGammaKey, setIsDeletingGammaKey] = useState(false);

  const contentClassName = isModal
    ? 'p-3 sm:p-6 overflow-y-auto max-h-[calc(90vh-120px)]'
    : 'p-3 sm:p-6 overflow-y-auto min-h-[calc(100dvh-120px)]';

  // ----- Data loading -----
  const loadUsers = async () => {
    if (!user || user.role !== 'admin') return;
    setIsLoadingUsers(true);
    try {
      const list = await apiService.getUsers();
      setUsers(list as UserRow[]);
    } catch (e) {
      console.error('Failed to load users:', e);
    }
    setIsLoadingUsers(false);
  };

  const loadLLMs = async () => {
    try {
      const list = await apiService.getLLMProviders();
      setAvailableLLMs(list);
    } catch (e) {
      console.error('Failed to load LLMs:', e);
    }
  };

  const loadApiKeyStatus = async () => {
    setIsLoadingApiKeys(true);
    try {
      const res = await apiService.getApiKeyStatus();
      setApiKeyProviders(res.providers);
      setEncryptionAvailable(res.encryption_available);
    } catch (e) {
      console.error('Failed to load API key status:', e);
    }
    setIsLoadingApiKeys(false);
  };

  const loadGammaStatus = async () => {
    try {
      const data = await apiService.getGammaStatus();
      setGammaStatus(data);
    } catch (e) { console.error('Failed to load Gamma status:', e); }
  };

  const handleSetGammaKey = async () => {
    if (!gammaKeyInput.trim()) return;
    setIsSavingGammaKey(true);
    try {
      await apiService.setGammaApiKey(gammaKeyInput.trim());
      setGammaKeyInput('');
      setShowGammaKey(false);
      setSuccess('Gamma API key saved');
      loadGammaStatus();
    } catch (err: any) {
      setError(err.message || 'Failed to save Gamma key');
    }
    setIsSavingGammaKey(false);
  };

  const handleDeleteGammaKey = async () => {
    setIsDeletingGammaKey(true);
    try {
      await apiService.deleteGammaApiKey();
      setSuccess('Gamma API key removed');
      loadGammaStatus();
    } catch (err: any) {
      setError(err.message || 'Failed to remove Gamma key');
    }
    setIsDeletingGammaKey(false);
  };

  useEffect(() => {
    if (isVisible && user?.role === 'admin') {
      loadUsers();
      loadLLMs();
      loadApiKeyStatus();
      loadGammaStatus();
    }
  }, [isVisible, user]);

  // ----- Live AD Search (debounced) -----
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2 || !isSearchAvailable) {
      if (q.length < 2) setSearchResults([]);
      return;
    }
    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiService.searchAdUsers(q);
        setSearchResults(res.results || []);
        setSelectedAdUser(null);
      } catch (err: any) {
        if (err.message?.includes('501')) {
          setIsSearchAvailable(false);
          setError('User search is not configured.');
        } else {
          setError(err.message || 'Search failed');
        }
        setSearchResults([]);
      }
      setIsSearching(false);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery, isSearchAvailable]);

  // ----- Add User -----
  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    if (!selectedAdUser) { setError('Select a user first'); return; }
    if (newRole === 'user' && selectedLLMs.length === 0) { setError('Select at least one LLM'); return; }

    const qp = parseQuotaParts(newSessionQuotaDays, newSessionQuotaHours, newSessionQuotaMinutes);
    if (qp === 'invalid') { setError('Invalid quota value'); return; }

    const costVal = newCostQuota.trim() ? parseFloat(newCostQuota) : null;
    if (costVal !== null && (isNaN(costVal) || costVal < 0)) { setError('Invalid cost quota'); return; }

    const id = selectedAdUser.ad_id || selectedAdUser.email || selectedAdUser.username;
    if (!id) { setError('User has no identifier'); return; }

    setIsAdding(true);
    try {
      await apiService.syncAdUser(id, newRole, {
        llmPermissions: newRole === 'user' ? selectedLLMs : undefined,
        sessionQuotaMinutes: qp.totalMinutes,
        costQuotaUsd: costVal,
        hasDocumentConverter: newDocConverter,
        hasPresentationCreator: newPresentationCreator,
        presentationQualityTiers: newPresentationCreator ? newPresentationTiers : [],
        cloudRole: newCloudRole,
      });
      setSuccess('User added successfully!');
      setSearchQuery(''); setSearchResults([]); setSelectedAdUser(null);
      setNewRole('user'); setSelectedLLMs([]);
      setNewSessionQuotaDays(''); setNewSessionQuotaHours(''); setNewSessionQuotaMinutes('');
      setNewCostQuota('');
      setNewDocConverter(false); setNewPresentationCreator(false);
      setNewPresentationTiers([]); setNewCloudRole('none');
      setShowAddUser(false);
      loadUsers();
    } catch (err: any) {
      setError(err.message || 'Failed to add user');
    }
    setIsAdding(false);
  };

  // ----- Toggle User -----
  const handleToggleUser = async (u: UserRow) => {
    setError(''); setSuccess('');
    try {
      const res = await apiService.updateUser(u.id, { is_active: !u.is_active });
      setUsers(prev => prev.map(x => (x.id === res.user.id ? res.user : x)));
      setSuccess(`User ${res.user.is_active ? 'enabled' : 'disabled'}`);
    } catch (err: any) {
      setError(err.message || 'Failed to toggle user');
    }
  };

  // ----- Edit User -----
  const openUserEditor = (u: UserRow) => {
    setError(''); setSuccess('');
    setEditingUser(u);
    setExpandedUserId(u.id);
    setEditRole(u.role);
    setEditLLMs(u.llm_permissions || []);
    const { days, hours, minutes } = splitQuota(u.session_quota_minutes);
    setEditSessionD(days); setEditSessionH(hours); setEditSessionM(minutes);
    setEditCostQuota(u.cost_quota_usd ?? '');
    setEditDocConverter(u.has_document_converter ?? false);
    setEditPresentationCreator(u.has_presentation_creator ?? false);
    setEditPresentationTiers(u.presentation_quality_tiers ?? []);
    setEditCloudRole((u.cloud_role ?? 'none') as 'none' | 'cloud_admin' | 'cloud_operator' | 'cloud_viewer');
    // Init per-model quotas
    const mq: Record<number, string> = {};
    u.model_quotas?.forEach(q => {
      mq[q.provider_id] = q.quota_minutes !== null ? q.quota_minutes.toString() : '';
    });
    setEditModelQuotas(mq);
  };

  const closeUserEditor = () => {
    setEditingUser(null);
    setExpandedUserId(null);
  };

  const handleSaveCloudRole = async () => {
    if (!editingUser) return;
    setError(''); setSuccess(''); setIsSavingCloudRole(true);
    try {
      await apiService.updateUserCloudRole(editingUser.id, editCloudRole);
      setUsers(prev => prev.map(x => x.id === editingUser.id ? { ...x, cloud_role: editCloudRole } : x));
      setEditingUser(prev => prev ? { ...prev, cloud_role: editCloudRole } : prev);
      setSuccess(`Cloud role updated to '${editCloudRole === 'none' ? 'default' : editCloudRole}'`);
    } catch (err: any) {
      setError(err.message || 'Failed to update cloud role');
    }
    setIsSavingCloudRole(false);
  };

  const handleSaveUserUpdates = async () => {
    if (!editingUser) return;
    setError(''); setSuccess(''); setIsSavingEdit(true);

    const qp = parseQuotaParts(editSessionD, editSessionH, editSessionM);
    if (qp === 'invalid') { setError('Invalid session quota'); setIsSavingEdit(false); return; }

    const costVal = editCostQuota.toString().trim() ? parseFloat(editCostQuota) : null;
    if (costVal !== null && (isNaN(costVal) || costVal < 0)) { setError('Invalid cost quota'); setIsSavingEdit(false); return; }

    // Build model_quotas payload
    const modelQuotaPayload = Object.entries(editModelQuotas)
      .filter(([, val]) => val !== undefined)
      .map(([pid, val]) => ({
        provider_id: parseInt(pid, 10),
        quota_minutes: (val as string).trim() ? parseInt(val as string, 10) : null,
      }));

    try {
      const res = await apiService.updateUser(editingUser.id, {
        role: editRole,
        llm_permissions: editRole === 'user' ? editLLMs : undefined,
        session_quota_minutes: qp.totalMinutes,
        cost_quota_usd: costVal,
        has_document_converter: editDocConverter,
        has_presentation_creator: editPresentationCreator,
        presentation_quality_tiers: editPresentationCreator ? editPresentationTiers : undefined,
        model_quotas: modelQuotaPayload.length > 0 ? modelQuotaPayload : undefined,
      });
      setUsers(prev => prev.map(x => (x.id === res.user.id ? res.user : x)));
      setSuccess('User updated');
      closeUserEditor();
    } catch (err: any) {
      setError(err.message || 'Failed to update user');
    }
    setIsSavingEdit(false);
  };

  const handleDeleteUser = async (u: UserRow) => {
    if (!window.confirm(`Delete ${u.username}? This cannot be undone.`)) return;
    setIsDeletingUser(u.id);
    try {
      await apiService.deleteUser(u.id);
      setUsers(prev => prev.filter(x => x.id !== u.id));
      setSuccess('User deleted');
    } catch (err: any) {
      setError(err.message || 'Failed to delete user');
    }
    setIsDeletingUser(null);
  };

  // ----- Create LLM Provider -----
  const handleCreateLlm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    if (!llmForm.name.trim() || !llmForm.display_name.trim() || !llmForm.model_name.trim()) {
      setError('Name, display name, and model name are required'); return;
    }
    setIsSavingLlm(true);
    try {
      await apiService.createLLMProvider({
        name: llmForm.name.trim(),
        display_name: llmForm.display_name.trim(),
        model_name: llmForm.model_name.trim(),
        provider_type: llmForm.provider_type,
        api_endpoint: llmForm.api_endpoint.trim() || undefined,
        api_version: llmForm.api_version.trim() || undefined,
        api_key_env_var: llmForm.api_key_env_var.trim() || undefined,
        max_tokens: parseInt(llmForm.max_tokens, 10) || 4096,
        temperature: isNaN(parseFloat(llmForm.temperature)) ? 0.7 : parseFloat(llmForm.temperature),
        system_prompt: llmForm.system_prompt.trim() || undefined,
        is_active: llmForm.is_active,
        supports_code: llmForm.supports_code,
        supports_document_upload: llmForm.supports_document_upload,
        supports_streaming: llmForm.supports_streaming,
        input_cost_per_1m: parseFloat(llmForm.input_cost_per_1m) || 0,
        output_cost_per_1m: parseFloat(llmForm.output_cost_per_1m) || 0,
      } as any);
      setSuccess('LLM provider created');
      // If API key was provided, encrypt it into DB
      if (llmForm.api_key.trim()) {
        try {
          const providers = await apiService.getLLMProviders();
          const created = providers.find((p: LLMProvider) => p.name === llmForm.name.trim());
          if (created) await apiService.setApiKey(created.id, llmForm.api_key.trim());
        } catch { /* non-fatal — key can be set later */ }
      }
      setLlmForm({
        name: '', display_name: '', model_name: '', provider_type: 'openai',
        api_endpoint: '', api_version: '', api_key_env_var: '', api_key: '', max_tokens: '4096',
        temperature: '0.7', system_prompt: '', is_active: true,
        supports_code: true, supports_document_upload: false, supports_streaming: false,
        input_cost_per_1m: '0', output_cost_per_1m: '0',
      });
      setShowAddModel(false);
      loadLLMs();
      loadApiKeyStatus();
    } catch (err: any) {
      setError(err.message || 'Failed to create provider');
    }
    setIsSavingLlm(false);
  };

  // ----- Delete LLM Provider -----
  const handleDeleteLlm = async (id: number) => {
    if (!window.confirm('Delete this provider?')) return;
    try {
      await apiService.deleteLLMProvider(id);
      setSuccess('Provider deleted');
      if (expandedModelId === id) setExpandedModelId(null);
      loadLLMs();
      loadApiKeyStatus();
    } catch (err: any) {
      setError(err.message || 'Failed to delete provider');
    }
  };

  // ----- API Key Handlers -----
  const handleSetApiKey = async (providerId: number) => {
    const key = apiKeyInputs[providerId]?.trim();
    if (!key) { setError('Please enter an API key'); return; }
    setError(''); setSuccess('');
    setSettingKeyFor(providerId);
    try {
      const res = await apiService.setApiKey(providerId, key);
      setSuccess(res.message);
      setApiKeyInputs(prev => ({ ...prev, [providerId]: '' }));
      loadApiKeyStatus();
      loadLLMs();
    } catch (err: any) {
      setError(err.message || 'Failed to set API key');
    }
    setSettingKeyFor(null);
  };

  const handleDeleteApiKey = async (providerId: number) => {
    setError(''); setSuccess('');
    setDeletingKeyFor(providerId);
    try {
      const res = await apiService.deleteApiKey(providerId);
      setSuccess(res.message);
      loadApiKeyStatus();
      loadLLMs();
    } catch (err: any) {
      setError(err.message || 'Failed to remove API key');
    }
    setDeletingKeyFor(null);
  };

  const handleVerifyApiKey = async (providerId: number) => {
    setError(''); setSuccess('');
    setVerifyingKeyFor(providerId);
    try {
      const res = await apiService.verifyApiKey(providerId);
      if (res.status === 'success') {
        setSuccess(res.message);
      } else {
        setError(res.message);
      }
    } catch (err: any) {
      setError(err.message || 'Verification failed');
    }
    setVerifyingKeyFor(null);
  };

  const handleMigrateKeys = async () => {
    if (!window.confirm('Migrate all existing .env API keys into encrypted DB storage?')) return;
    setError(''); setSuccess('');
    setIsMigrating(true);
    try {
      const res = await apiService.migrateApiKeysFromEnv();
      setSuccess(res.message);
      loadApiKeyStatus();
      loadLLMs();
    } catch (err: any) {
      setError(err.message || 'Migration failed');
    }
    setIsMigrating(false);
  };

  // ----- LLM Edit -----
  const openLlmEditor = (providerId: number) => {
    const llm = availableLLMs.find(l => l.id === providerId);
    if (!llm) return;
    setEditingLlmId(providerId);
    setExpandedModelId(providerId);
    setLlmEditForm({
      display_name: llm.display_name || '',
      model_name: llm.model_name || '',
      api_endpoint: llm.api_endpoint || '',
      api_version: llm.api_version || '',
      max_tokens: String(llm.max_tokens || 4096),
      temperature: String(llm.temperature ?? 0.7),
      system_prompt: llm.system_prompt || '',
      is_active: llm.is_active,
      supports_code: llm.supports_code,
      supports_document_upload: llm.supports_document_upload,
      input_cost_per_1m: String(llm.input_cost_per_1m ?? 0),
      output_cost_per_1m: String(llm.output_cost_per_1m ?? 0),
    });
  };

  const handleUpdateLlm = async (providerId: number) => {
    setError(''); setSuccess('');
    setIsSavingLlmEdit(true);
    try {
      await apiService.updateLLMProvider(providerId, {
        display_name: llmEditForm.display_name.trim() || undefined,
        model_name: llmEditForm.model_name.trim() || undefined,
        api_endpoint: llmEditForm.api_endpoint.trim() || undefined,
        api_version: llmEditForm.api_version.trim() || undefined,
        max_tokens: parseInt(llmEditForm.max_tokens, 10) || 4096,
        temperature: isNaN(parseFloat(llmEditForm.temperature)) ? 0.7 : parseFloat(llmEditForm.temperature),
        system_prompt: llmEditForm.system_prompt.trim() || undefined,
        is_active: llmEditForm.is_active,
        supports_code: llmEditForm.supports_code,
        supports_document_upload: llmEditForm.supports_document_upload,
        input_cost_per_1m: parseFloat(llmEditForm.input_cost_per_1m) || 0,
        output_cost_per_1m: parseFloat(llmEditForm.output_cost_per_1m) || 0,
      } as any);
      setSuccess('Model updated successfully');
      setEditingLlmId(null);
    } catch (err: any) {
      setError(err.message || 'Failed to update model');
    } finally {
      loadLLMs();
      loadApiKeyStatus();
      setIsSavingLlmEdit(false);
    }
  };

  const handleToggleLlm = async (providerId: number, currentActive: boolean) => {
    setError(''); setSuccess('');
    try {
      await apiService.updateLLMProvider(providerId, { is_active: !currentActive } as any);
      setSuccess(`Model ${!currentActive ? 'enabled' : 'disabled'}`);
      loadLLMs();
      loadApiKeyStatus();
    } catch (err: any) {
      setError(err.message || 'Failed to toggle model');
    }
  };

  // ----- Filtered & partitioned lists -----
  const filteredUsers = users.filter(u => {
    if (!userFilter) return true;
    const q = userFilter.toLowerCase();
    return u.username.toLowerCase().includes(q)
      || (u.email || '').toLowerCase().includes(q)
      || u.role.toLowerCase().includes(q);
  });
  const userAccounts = filteredUsers.filter(u => u.role === 'user');
  const adminAccounts = filteredUsers.filter(u => u.role === 'admin');

  if (!isVisible) return null;
  
  // ⚠️ Security: Only admins can access this panel
  if (user?.role !== 'admin') {
    return null;
  }

  // ----- Reusable inline edit panel for expanded user card -----
  const renderUserEditPanel = () => {
    if (!editingUser) return null;
    return (
      <div className="border-t-2 border-primary/20 bg-gradient-to-b from-primary/3 to-transparent p-4 sm:p-6 space-y-5">
        {/* Edit panel header */}
        <div className="flex items-center gap-2.5 pb-3 border-b border-border/60">
          <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary to-primary/60 flex items-center justify-center text-white font-bold text-xs shrink-0">
            {editingUser.username.charAt(0).toUpperCase()}
          </div>
          <div>
            <p className="text-sm font-semibold">{editingUser.username}</p>
            <p className="text-xs text-muted-foreground">{editingUser.email}</p>
          </div>
          <span className="ml-auto text-xs px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium border border-primary/20">Editing</span>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {/* Left column */}
          <div className="space-y-4">
            {/* Role */}
            <div className="space-y-2">
              <label className="text-sm font-medium">Role</label>
              <div className="flex gap-3">
                {(['user', 'admin'] as const).map(r => (
                  <button key={r} type="button"
                    onClick={() => { setEditRole(r); if (r === 'admin') setEditLLMs([]); }}
                    className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${editRole === r
                      ? r === 'admin' ? 'bg-purple-500/10 border-purple-500/40 text-purple-700' : 'bg-blue-500/10 border-blue-500/40 text-blue-700'
                      : 'border-border hover:bg-muted'
                    }`}>
                    {r === 'admin' ? '🛡️ Admin' : '👤 User'}
                  </button>
                ))}
              </div>
            </div>

            {/* Session Quota */}
            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> Session Quota</label>
              <div className="grid grid-cols-3 gap-2">
                <div className="relative">
                  <input type="number" min="0" value={editSessionD} onChange={e => setEditSessionD(e.target.value)}
                    placeholder="0" className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring pr-12" />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">days</span>
                </div>
                <div className="relative">
                  <input type="number" min="0" value={editSessionH} onChange={e => setEditSessionH(e.target.value)}
                    placeholder="0" className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring pr-12" />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">hrs</span>
                </div>
                <div className="relative">
                  <input type="number" min="0" value={editSessionM} onChange={e => setEditSessionM(e.target.value)}
                    placeholder="0" className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring pr-12" />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">min</span>
                </div>
              </div>
              {editingUser.session_used_seconds !== undefined && editingUser.session_used_seconds > 0 && (
                <p className="text-xs text-muted-foreground">Used: {formatDuration(editingUser.session_used_seconds)}</p>
              )}
            </div>

            {/* Cost Quota */}
            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center gap-1.5"><DollarSign className="w-3.5 h-3.5" /> Cost Quota (USD)</label>
              <input type="number" min="0" step="0.01" value={editCostQuota}
                onChange={e => setEditCostQuota(e.target.value)}
                placeholder="e.g. 10.00 — blank = unlimited"
                className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
              {editingUser.cost_used_usd && parseFloat(editingUser.cost_used_usd) > 0 && (
                <p className="text-xs text-muted-foreground">
                  Spent: ${parseFloat(editingUser.cost_used_usd).toFixed(4)}
                  {editingUser.cost_quota_usd && ` / $${parseFloat(editingUser.cost_quota_usd).toFixed(2)}`}
                </p>
              )}
            </div>

            {/* Document Converter Toggle */}
            <div className="flex items-center justify-between p-3 rounded-lg border bg-muted/20">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center">
                  <FileText className="w-4 h-4 text-white" />
                </div>
                <div>
                  <p className="text-sm font-medium">Document Converter</p>
                  <p className="text-xs text-muted-foreground">Convert documents between formats</p>
                </div>
              </div>
              <button type="button" onClick={() => setEditDocConverter(!editDocConverter)}
                className={`relative w-11 h-6 rounded-full transition-colors ${editDocConverter ? 'bg-primary' : 'bg-muted-foreground/30'}`}>
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${editDocConverter ? 'translate-x-5' : ''}`} />
              </button>
            </div>

            {/* Presentation Creator Toggle */}
            <div className="flex items-center justify-between p-3 rounded-lg border bg-muted/20">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-orange-500 to-rose-500 flex items-center justify-center">
                  <FileText className="w-4 h-4 text-white" />
                </div>
                <div>
                  <p className="text-sm font-medium">Presentation Creator</p>
                  <p className="text-xs text-muted-foreground">AI-powered multi-model presentations</p>
                </div>
              </div>
              <button type="button" onClick={() => setEditPresentationCreator(!editPresentationCreator)}
                className={`relative w-11 h-6 rounded-full transition-colors ${editPresentationCreator ? 'bg-primary' : 'bg-muted-foreground/30'}`}>
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${editPresentationCreator ? 'translate-x-5' : ''}`} />
              </button>
            </div>

            {/* Presentation Quality Tiers (multi-select) */}
            {editPresentationCreator && (
              <div className="ml-11 space-y-2">
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Quality Tiers (select one or both)</label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { value: 'pro', label: 'Pro', desc: 'GPT + Claude', color: 'amber' },
                    { value: 'gini_pro', label: 'Gini Pro', desc: 'Gamma AI', color: 'violet' },
                  ] as const).map(tier => {
                    const isSelected = editPresentationTiers.includes(tier.value);
                    return (
                      <button
                        key={tier.value}
                        type="button"
                        onClick={() => {
                          setEditPresentationTiers(prev =>
                            prev.includes(tier.value)
                              ? prev.filter(t => t !== tier.value)
                              : [...prev, tier.value]
                          );
                        }}
                        className={`flex items-center gap-2 p-2.5 rounded-lg border text-left transition-all ${
                          isSelected
                            ? `bg-${tier.color}-500/10 border-${tier.color}-500/40 text-${tier.color}-600`
                            : 'border-border/40 hover:bg-muted/50 text-muted-foreground'
                        }`}
                      >
                        <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 ${
                          isSelected ? `border-${tier.color}-500 bg-${tier.color}-500` : 'border-muted-foreground/40'
                        }`}>
                          {isSelected && <Check className="w-3 h-3 text-white" />}
                        </div>
                        <div>
                          <span className="text-xs font-semibold">{tier.label}</span>
                          <span className="text-[10px] opacity-70 ml-1">{tier.desc}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Cloud Automation Role */}
            <div className="p-3 rounded-lg border bg-muted/20 space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-500 to-blue-600 flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4 text-white" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium">Cloud Automation Role</p>
                  <p className="text-xs text-muted-foreground">Controls access level in the Cloud Automation service</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { value: 'none', label: 'Default', desc: editingUser?.role === 'admin' ? 'cloud_admin' : 'cloud_viewer' },
                  { value: 'cloud_admin', label: 'Admin', desc: 'Full access' },
                  { value: 'cloud_operator', label: 'Operator', desc: 'Create resources' },
                  { value: 'cloud_viewer', label: 'Viewer', desc: 'Read-only' },
                ] as const).map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setEditCloudRole(opt.value)}
                    className={`flex items-center gap-2 p-2.5 rounded-lg border text-left transition-all ${
                      editCloudRole === opt.value
                        ? 'bg-sky-500/10 border-sky-500/40 text-sky-700'
                        : 'border-border/40 hover:bg-muted/50 text-muted-foreground'
                    }`}
                  >
                    <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      editCloudRole === opt.value ? 'border-sky-500 bg-sky-500' : 'border-muted-foreground/40'
                    }`}>
                      {editCloudRole === opt.value && <div className="w-2 h-2 rounded-full bg-white" />}
                    </div>
                    <div>
                      <span className="text-xs font-semibold">{opt.label}</span>
                      <span className="text-[10px] opacity-70 ml-1">({opt.desc})</span>
                    </div>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleSaveCloudRole}
                disabled={isSavingCloudRole || editCloudRole === (editingUser?.cloud_role ?? 'none')}
                className="w-full py-1.5 rounded-lg text-xs font-semibold bg-sky-500 text-white hover:bg-sky-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {isSavingCloudRole ? 'Saving…' : 'Save Cloud Role'}
              </button>
            </div>

            {/* LLM Access */}
            {editRole === 'user' && (
              <div className="space-y-2">
                <label className="text-sm font-medium flex items-center gap-1.5"><Settings className="w-3.5 h-3.5" /> Model Access</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto border rounded-lg p-3 bg-muted/20">
                  {availableLLMs.map(llm => (
                    <label key={llm.id} className={`flex items-center gap-2 p-2 rounded-lg border transition-colors cursor-pointer ${
                      editLLMs.includes(llm.name) ? 'bg-primary/5 border-primary/30' : 'border-transparent hover:bg-muted/50'
                    }`}>
                      <input type="checkbox" checked={editLLMs.includes(llm.name)}
                        onChange={e => setEditLLMs(e.target.checked ? [...editLLMs, llm.name] : editLLMs.filter(n => n !== llm.name))}
                        className="text-primary" />
                      <span className="text-sm">{llm.display_name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right column — Per-model quotas */}
          <div className="space-y-3">
            <label className="text-sm font-medium">Per-Model Quotas (minutes)</label>
            <div className="space-y-2.5 max-h-[260px] sm:max-h-[340px] overflow-y-auto border rounded-lg p-2 sm:p-3 bg-muted/20">
              {availableLLMs.map(llm => {
                const existing = editingUser.model_quotas?.find(q => q.provider_id === llm.id);
                return (
                  <div key={llm.id} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">{llm.display_name}</span>
                      {existing && (
                        <span className="text-xs text-muted-foreground">Used: {formatDuration(existing.used_seconds)}</span>
                      )}
                    </div>
                    <input type="number" min="0"
                      value={editModelQuotas[llm.id] ?? ''}
                      onChange={e => setEditModelQuotas(prev => ({ ...prev, [llm.id]: e.target.value }))}
                      placeholder="Minutes (blank = unlimited)"
                      className="w-full px-3 py-1.5 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                    {existing && existing.quota_minutes !== null && (
                      <ModelQuotaBar quotaMinutes={existing.quota_minutes} usedSeconds={existing.used_seconds} remainingSeconds={existing.remaining_seconds} />
                    )}
                  </div>
                );
              })}
              {availableLLMs.length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-3">No models configured. Add models in the AI Model Management tab.</p>
              )}
            </div>
          </div>
        </div>

        {/* Save / Cancel */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-4 border-t border-border/60">
          <button onClick={closeUserEditor}
            className="px-4 py-2.5 sm:py-2 rounded-xl border text-sm hover:bg-muted transition-colors tap-target">
            Cancel
          </button>
          <button onClick={handleSaveUserUpdates} disabled={isSavingEdit}
            className="flex items-center justify-center gap-2 px-5 py-2.5 sm:py-2 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 disabled:opacity-60 transition-opacity tap-target">
            {isSavingEdit
              ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Saving…</>
              : <><CheckCircle className="w-3.5 h-3.5" /> Save Changes</>
            }
          </button>
        </div>
      </div>
    );
  };

  // =======================================================================
  // Render
  // =======================================================================
  return (
    <div className={isModal ? 'fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-2 sm:p-4' : 'min-h-[100dvh] w-full bg-background'}>
      <div className={isModal ? 'bg-card border border-border rounded-2xl shadow-2xl max-w-5xl w-full max-h-[90vh] overflow-hidden' : 'bg-background w-full min-h-[100dvh]'}>
        {/* Header */}
        <div className="relative flex items-center justify-between px-4 sm:px-6 py-4 bg-gradient-to-r from-primary/8 via-background to-violet-500/5 overflow-hidden">
          {/* Background glow */}
          <div className="absolute inset-0 bg-gradient-to-r from-primary/5 to-transparent pointer-events-none" />
          <div className="absolute bottom-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-primary/30 to-transparent" />

          <div className="flex items-center gap-3 min-w-0 relative">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-primary to-primary/70 flex items-center justify-center shadow-md shadow-primary/20 shrink-0">
              <Shield className="w-4.5 h-4.5 text-white" style={{ width: '18px', height: '18px' }} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                <span className="gradient-text">Admin</span>
                <span className="text-foreground"> Panel</span>
              </h2>
              <p className="text-[11px] text-muted-foreground hidden sm:block">Manage users, models &amp; settings</p>
            </div>
          </div>

          <div className="flex items-center gap-2 relative">
            <span className="hidden sm:flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              {users.length} users
            </span>
            <button onClick={onClose}
              className="w-8 h-8 rounded-xl flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all hover:scale-105 active:scale-95 shrink-0">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className={contentClassName}>
          {/* Alerts */}
          {error && (
            <div className="flex items-center gap-3 p-3 rounded-xl border border-destructive/25 bg-destructive/5 text-destructive text-sm mb-5 animate-slide-up">
              <div className="w-1 self-stretch rounded-full bg-destructive shrink-0" />
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="flex-1">{error}</span>
              <button onClick={() => setError('')} className="p-1 rounded-lg hover:bg-destructive/10 transition-colors shrink-0"><X className="w-3.5 h-3.5" /></button>
            </div>
          )}
          {success && (
            <div className="flex items-center gap-3 p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 text-emerald-700 text-sm mb-5 animate-slide-up">
              <div className="w-1 self-stretch rounded-full bg-emerald-500 shrink-0" />
              <CheckCircle className="w-4 h-4 shrink-0" />
              <span className="flex-1">{success}</span>
              <button onClick={() => setSuccess('')} className="p-1 rounded-lg hover:bg-emerald-500/10 transition-colors shrink-0"><X className="w-3.5 h-3.5" /></button>
            </div>
          )}

          {/* Tabs */}
          <div className="flex gap-0 mb-5 border-b border-border overflow-x-auto scrollbar-mobile-hide">
            {([
              { id: 'users',  label: 'Users',  icon: Users,    color: 'text-blue-500' },
              { id: 'models', label: 'Models', icon: Settings,  color: 'text-violet-500' },
              { id: 'usage',  label: 'Usage',  icon: DollarSign,color: 'text-emerald-500' },
              { id: 'logs',   label: 'Logs',   icon: FileText,  color: 'text-amber-500' },
            ] as const).map(({ id, label, icon: Icon, color }) => (
              <button key={id} onClick={() => { setActiveTab(id); setModelFilter(''); setUserFilter(''); }}
                className={`relative flex items-center gap-2 px-4 py-3 text-sm font-medium transition-all whitespace-nowrap border-b-2 -mb-px ${
                  activeTab === id
                    ? `border-primary text-foreground`
                    : 'border-transparent text-muted-foreground hover:text-foreground hover:border-border'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${activeTab === id ? color : ''}`} />
                {label}
                {id === 'users' && users.length > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${activeTab === id ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'}`}>
                    {users.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* ============================================================= */}
          {/* TAB: User Management (unified)                                 */}
          {/* ============================================================= */}
          {activeTab === 'users' && (
            <div className="space-y-6">
              {/* Summary stat cards */}
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 sm:gap-3">
                {[
                  { label: 'Total',    value: users.length,                             iconBg: 'bg-primary/10',    icon: <Users className="w-4 h-4 text-primary" />,       val: 'text-foreground' },
                  { label: 'Active',   value: users.filter(u => u.is_active).length,    iconBg: 'bg-emerald-500/10',icon: <CheckCircle className="w-4 h-4 text-emerald-600" />, val: 'text-emerald-600' },
                  { label: 'Disabled', value: users.filter(u => !u.is_active).length,   iconBg: 'bg-amber-500/10',  icon: <AlertTriangle className="w-4 h-4 text-amber-600" />,val: 'text-amber-600' },
                  { label: 'Admins',   value: users.filter(u => u.role === 'admin').length, iconBg: 'bg-purple-500/10',icon: <Shield className="w-4 h-4 text-purple-600" />,  val: 'text-purple-600', hidden: true },
                  { label: 'Users',    value: users.filter(u => u.role === 'user').length,  iconBg: 'bg-blue-500/10',  icon: <Users className="w-4 h-4 text-blue-600" />,     val: 'text-blue-600',   hidden: true },
                ].map(({ label, value, iconBg, icon, val, hidden }) => (
                  <div key={label} className={`bg-card border border-border rounded-xl p-3 sm:p-4 flex flex-col items-center gap-2 hover:border-border/80 hover:shadow-sm transition-all ${hidden ? 'hidden sm:flex' : 'flex'}`}>
                    <div className={`w-8 h-8 rounded-lg ${iconBg} flex items-center justify-center`}>{icon}</div>
                    <p className={`text-xl sm:text-2xl font-bold ${val}`}>{value}</p>
                    <p className="text-[10px] sm:text-xs text-muted-foreground font-medium">{label}</p>
                  </div>
                ))}
              </div>

              {/* ── Toolbar ─────────────────────────────────────────────── */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <input value={userFilter} onChange={e => setUserFilter(e.target.value)}
                    placeholder="Filter by username, email, or role…"
                    className="w-full pl-9 pr-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                  {userFilter && (
                    <button onClick={() => setUserFilter('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button onClick={loadUsers} disabled={isLoadingUsers}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs border border-border hover:bg-muted disabled:opacity-60 transition-colors">
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingUsers ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                  <button onClick={() => setShowAddUser(!showAddUser)}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                      showAddUser ? 'bg-muted border border-border' : 'bg-primary text-primary-foreground hover:opacity-90'
                    }`}>
                    {showAddUser ? <X className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                    {showAddUser ? 'Cancel' : 'Onboard User'}
                  </button>
                </div>
              </div>

              {/* ── Visual separator above user list ─────────────────────── */}
              <div className="border-t border-border/50" />

              {/* ---- Admin Accounts Section ---- */}
              {adminAccounts.length > 0 && (
                <div>
                  <div className="flex items-center gap-2.5 mb-3 px-1">
                    <div className="w-6 h-6 rounded-lg bg-purple-500/15 flex items-center justify-center">
                      <Shield className="w-3.5 h-3.5 text-purple-600" />
                    </div>
                    <h3 className="text-xs font-bold text-purple-700 uppercase tracking-widest">Administrators</h3>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-600 font-semibold border border-purple-500/20">{adminAccounts.length}</span>
                  </div>
                  <div className="space-y-2">
                    {adminAccounts.map(account => {
                      const isExpanded = expandedUserId === account.id && editingUser?.id === account.id;
                      return (
                        <div key={account.id} className={`bg-background border border-border rounded-xl overflow-hidden transition-all hover:shadow-sm ${account.is_active ? 'border-l-[3px] border-l-purple-500/60 hover:border-l-purple-500' : 'border-l-[3px] border-l-amber-500/50 hover:border-l-amber-500 opacity-75'}`}>
                          <div className="flex items-center gap-2 sm:gap-3 p-3 sm:p-4">
                            {/* Avatar */}
                            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-gradient-to-br from-purple-500 to-violet-600 flex items-center justify-center text-white font-bold text-xs sm:text-sm shrink-0">
                              {account.username.charAt(0).toUpperCase()}
                            </div>
                            {/* Info */}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p className="font-medium truncate">{account.username}</p>
                                <span className="text-xs px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-600 font-medium shrink-0">Admin</span>
                                {account.ad_id && <span className="text-xs px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 shrink-0">AD</span>}
                                {!account.is_active && <span className="text-xs px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 shrink-0">Disabled</span>}
                              </div>
                              <p className="text-xs text-muted-foreground truncate">{account.email || 'No email'}</p>
                            </div>
                            {/* Actions */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button onClick={() => handleToggleUser(account)}
                                className={`p-1.5 rounded-lg border transition-colors ${account.is_active ? 'border-border hover:bg-amber-500/10 hover:text-amber-600' : 'border-border hover:bg-green-500/10 hover:text-green-600'}`}
                                title={account.is_active ? 'Disable' : 'Enable'}>
                                {account.is_active ? <ToggleLeft className="w-4 h-4" /> : <ToggleRight className="w-4 h-4" />}
                              </button>
                              <button onClick={() => isExpanded ? closeUserEditor() : openUserEditor(account)}
                                className={`p-1.5 rounded-lg border transition-colors ${isExpanded ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}
                                title="Edit">
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button onClick={() => handleDeleteUser(account)} disabled={isDeletingUser === account.id}
                                className="p-1.5 rounded-lg border border-border hover:bg-destructive/10 hover:text-destructive disabled:opacity-60 transition-colors"
                                title="Delete">
                                {isDeletingUser === account.id
                                  ? <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  : <Trash2 className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </div>
                          {/* Expanded edit panel */}
                          {isExpanded && editingUser && renderUserEditPanel()}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ---- User Accounts Section ---- */}
              <div>
                <div className="flex items-center gap-2.5 mb-3 px-1">
                  <div className="w-6 h-6 rounded-lg bg-blue-500/15 flex items-center justify-center">
                    <Users className="w-3.5 h-3.5 text-blue-600" />
                  </div>
                  <h3 className="text-xs font-bold text-blue-700 uppercase tracking-widest">Users</h3>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 font-semibold border border-blue-500/20">{userAccounts.length}</span>
                </div>
                {isLoadingUsers && (
                  <div className="flex items-center gap-3 py-8 justify-center">
                    <div className="w-5 h-5 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
                    <span className="text-sm text-muted-foreground">Loading users…</span>
                  </div>
                )}
                <div className="space-y-2">
                  {userAccounts.map(account => {
                    const isExpanded = expandedUserId === account.id && editingUser?.id === account.id;
                    return (
                      <div key={account.id} className={`bg-background border border-border rounded-xl overflow-hidden transition-all hover:shadow-sm ${
                        account.is_active
                          ? 'border-l-[3px] border-l-blue-500/50 hover:border-l-blue-500'
                          : 'border-l-[3px] border-l-amber-500/50 hover:border-l-amber-500 opacity-75'
                      }`}>
                        {/* Card header */}
                        <div className="flex items-center gap-2 sm:gap-3 p-3 sm:p-4">
                          {/* Avatar */}
                          <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-white font-bold text-xs sm:text-sm shrink-0 ${
                            account.is_active ? 'bg-gradient-to-br from-blue-500 to-cyan-600' : 'bg-gradient-to-br from-gray-400 to-gray-500'
                          }`}>
                            {account.username.charAt(0).toUpperCase()}
                          </div>
                          {/* Info */}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="font-medium truncate">{account.username}</p>
                              <span className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${
                                account.is_active ? 'bg-green-500/10 text-green-600' : 'bg-amber-500/10 text-amber-600'
                              }`}>
                                {account.is_active ? 'Active' : 'Disabled'}
                              </span>
                              {account.ad_id && <span className="text-xs px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 shrink-0">AD</span>}
                              {account.has_document_converter && (
                                <span className="text-xs px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 shrink-0">
                                  <FileText className="w-3 h-3 inline -mt-0.5" /> Converter
                                </span>
                              )}
                              {account.has_presentation_creator && (account.presentation_quality_tiers || []).length > 0 && (
                                <>
                                  {(account.presentation_quality_tiers || []).map((tier: string) => (
                                    <span key={tier} className={`text-xs px-1.5 py-0.5 rounded shrink-0 ${
                                      tier === 'gini_pro' ? 'bg-violet-500/10 text-violet-600' :
                                      'bg-amber-500/10 text-amber-600'
                                    }`}>
                                      <FileText className="w-3 h-3 inline -mt-0.5" /> {tier === 'gini_pro' ? 'Gini Pro' : 'Pro'}
                                    </span>
                                  ))}
                                </>
                              )}
                              {account.has_presentation_creator && (!account.presentation_quality_tiers || account.presentation_quality_tiers.length === 0) && (
                                <span className="text-xs px-1.5 py-0.5 rounded shrink-0 bg-orange-500/10 text-orange-600">
                                  <FileText className="w-3 h-3 inline -mt-0.5" /> PPT
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground truncate">{account.email || 'No email'}</p>
                            {/* Stats row */}
                            <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-xs text-muted-foreground">
                              <span className="flex items-center gap-1"><Settings className="w-3 h-3" /> {account.llm_permissions?.length ?? 0} models</span>
                              <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {formatQuotaMinutes(account.session_quota_minutes)}</span>
                              {account.cost_quota_usd ? (
                                <span className="flex items-center gap-1"><DollarSign className="w-3 h-3" /> ${parseFloat(account.cost_used_usd || '0').toFixed(2)} / ${parseFloat(account.cost_quota_usd).toFixed(2)}</span>
                              ) : parseFloat(account.cost_used_usd || '0') > 0 ? (
                                <span className="flex items-center gap-1"><DollarSign className="w-3 h-3" /> ${parseFloat(account.cost_used_usd || '0').toFixed(4)} spent</span>
                              ) : null}
                            </div>
                            {/* Per-model quotas pills */}
                            {account.model_quotas && account.model_quotas.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {account.model_quotas.map(mq => (
                                  <span key={mq.provider_id} className={`text-xs px-1.5 py-0.5 rounded ${
                                    mq.quota_minutes !== null && mq.remaining_seconds !== null && mq.remaining_seconds <= 0
                                      ? 'bg-red-500/10 text-red-600'
                                      : 'bg-muted text-muted-foreground'
                                  }`}>
                                    {mq.provider_display_name}: {mq.quota_minutes !== null ? formatQuotaMinutes(mq.quota_minutes) : '∞'}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          {/* Actions */}
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button onClick={() => handleToggleUser(account)}
                              className={`p-1.5 rounded-lg border transition-colors ${account.is_active ? 'border-border hover:bg-amber-500/10 hover:text-amber-600' : 'border-border hover:bg-green-500/10 hover:text-green-600'}`}
                              title={account.is_active ? 'Disable' : 'Enable'}>
                              {account.is_active ? <ToggleLeft className="w-4 h-4" /> : <ToggleRight className="w-4 h-4" />}
                            </button>
                            <button onClick={() => isExpanded ? closeUserEditor() : openUserEditor(account)}
                              className={`p-1.5 rounded-lg border transition-colors ${isExpanded ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}
                              title="Edit">
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={() => handleDeleteUser(account)} disabled={isDeletingUser === account.id}
                              className="p-1.5 rounded-lg border border-border hover:bg-destructive/10 hover:text-destructive disabled:opacity-60 transition-colors"
                              title="Delete">
                              {isDeletingUser === account.id
                                ? <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                : <Trash2 className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                        {/* Expanded edit panel */}
                        {isExpanded && editingUser && renderUserEditPanel()}
                      </div>
                    );
                  })}
                  {userAccounts.length === 0 && !isLoadingUsers && !userFilter && (
                    <div className="text-center py-10 bg-gradient-to-b from-muted/20 to-transparent rounded-2xl border border-dashed border-border">
                      <div className="w-12 h-12 rounded-2xl bg-blue-500/10 flex items-center justify-center mx-auto mb-3">
                        <Users className="w-6 h-6 text-blue-500" />
                      </div>
                      <p className="text-sm font-medium text-foreground mb-1">No users onboarded yet</p>
                      <p className="text-xs text-muted-foreground">Use the <span className="font-semibold text-primary">↑ Onboard User</span> button above to add your first user.</p>
                    </div>
                  )}
                  {userAccounts.length === 0 && !isLoadingUsers && userFilter && (
                    <div className="text-center py-8">
                      <Search className="w-6 h-6 text-muted-foreground/40 mx-auto mb-2" />
                      <p className="text-sm text-muted-foreground">No users matching &ldquo;{userFilter}&rdquo;</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ============================================================= */}
          {/* TAB: AI Model Management                                       */}
          {/* ============================================================= */}
          {activeTab === 'models' && (
            <div className="space-y-6">
              {/* Encryption status banner (compact) */}
              {!encryptionAvailable ? (
                <div className="flex items-center gap-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <p className="text-xs text-amber-700 flex-1">
                    <strong>Encryption not configured.</strong> Add <code className="px-1 py-0.5 rounded bg-amber-500/20 font-mono">ENCRYPTION_KEY</code> to .env to enable secure API key storage.
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-3 p-3 rounded-lg bg-green-500/10 border border-green-500/30">
                  <Shield className="w-4 h-4 text-green-600 shrink-0" />
                  <p className="text-xs text-green-700 flex-1">
                    <strong>Encryption active.</strong> API keys are encrypted (AES + HMAC) before database storage.
                  </p>
                  {apiKeyProviders.some(p => p.api_key_source === 'env') && (
                    <button onClick={handleMigrateKeys} disabled={isMigrating}
                      className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-green-600 text-white hover:bg-green-700 disabled:opacity-60 transition-colors">
                      <Upload className="w-3 h-3" />
                      {isMigrating ? 'Migrating...' : 'Migrate .env Keys'}
                    </button>
                  )}
                </div>
              )}

              {/* Summary cards */}
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 sm:gap-3">
                <div className="bg-background border border-border rounded-xl p-3 sm:p-4 flex flex-col items-center gap-1.5">
                  <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Settings className="w-4 h-4 text-primary" />
                  </div>
                  <p className="text-xl sm:text-2xl font-bold">{apiKeyProviders.length}</p>
                  <p className="text-[10px] sm:text-xs text-muted-foreground font-medium">Total</p>
                </div>
                <div className="bg-background border border-border rounded-xl p-3 sm:p-4 flex flex-col items-center gap-1.5">
                  <div className="w-8 h-8 rounded-lg bg-green-500/10 flex items-center justify-center">
                    <CheckCircle className="w-4 h-4 text-green-600" />
                  </div>
                  <p className="text-xl sm:text-2xl font-bold text-green-600">{apiKeyProviders.filter(p => p.has_api_key).length}</p>
                  <p className="text-[10px] sm:text-xs text-muted-foreground font-medium">Ready</p>
                </div>
                <div className="bg-background border border-border rounded-xl p-3 sm:p-4 flex flex-col items-center gap-1.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center">
                    <Shield className="w-4 h-4 text-emerald-600" />
                  </div>
                  <p className="text-xl sm:text-2xl font-bold text-emerald-600">{apiKeyProviders.filter(p => p.api_key_source === 'db').length}</p>
                  <p className="text-[10px] sm:text-xs text-muted-foreground font-medium">Encrypted</p>
                </div>
                <div className="bg-background border border-border rounded-xl p-3 sm:p-4 flex-col items-center gap-1.5 hidden sm:flex">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/10 flex items-center justify-center">
                    <FileText className="w-4 h-4 text-amber-600" />
                  </div>
                  <p className="text-xl sm:text-2xl font-bold text-amber-600">{apiKeyProviders.filter(p => p.api_key_source === 'env').length}</p>
                  <p className="text-[10px] sm:text-xs text-muted-foreground font-medium">Env Var</p>
                </div>
                <div className="bg-background border border-border rounded-xl p-3 sm:p-4 flex-col items-center gap-1.5 hidden sm:flex">
                  <div className="w-8 h-8 rounded-lg bg-red-500/10 flex items-center justify-center">
                    <AlertTriangle className="w-4 h-4 text-red-500" />
                  </div>
                  <p className="text-xl sm:text-2xl font-bold text-red-500">{apiKeyProviders.filter(p => p.api_key_source === 'none').length}</p>
                  <p className="text-[10px] sm:text-xs text-muted-foreground font-medium">No Key</p>
                </div>
              </div>

              {/* Gamma API Key Management */}
              <div className="bg-background border border-border rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center">
                    <Sparkles className="w-4 h-4 text-white" />
                  </div>
                  <div className="flex-1">
                    <h4 className="text-sm font-semibold flex items-center gap-2">
                      Gamma API
                      {gammaStatus?.configured ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-green-500/10 text-green-600 border border-green-500/20 font-bold">Active</span>
                      ) : (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground font-bold">Not Set</span>
                      )}
                    </h4>
                    <p className="text-xs text-muted-foreground">AI visual engine for Presentation Creator</p>
                  </div>
                </div>

                {gammaStatus?.configured && gammaStatus.key_preview && (
                  <div className="flex items-center gap-2 p-2.5 rounded-lg bg-muted/50 border border-border/40">
                    <Key className="w-3.5 h-3.5 text-muted-foreground" />
                    <code className="text-xs font-mono text-muted-foreground flex-1">{gammaStatus.key_preview}</code>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                      gammaStatus.source === 'db' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'
                    }`}>
                      {gammaStatus.source === 'db' ? 'Encrypted' : '.env'}
                    </span>
                    <button onClick={handleDeleteGammaKey} disabled={isDeletingGammaKey}
                      className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showGammaKey ? 'text' : 'password'}
                      value={gammaKeyInput}
                      onChange={e => setGammaKeyInput(e.target.value)}
                      placeholder="Paste Gamma API key…"
                      className="w-full px-3 py-2 pr-8 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                    <button onClick={() => setShowGammaKey(!showGammaKey)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      {showGammaKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button onClick={handleSetGammaKey} disabled={!gammaKeyInput.trim() || isSavingGammaKey}
                    className="px-4 py-2 rounded-lg text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-colors">
                    {isSavingGammaKey ? 'Saving…' : gammaStatus?.configured ? 'Update' : 'Save Key'}
                  </button>
                </div>
              </div>

              {/* Toolbar: Add Model + Filter + Refresh */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold flex items-center gap-2">
                    <Settings className="w-5 h-5 text-primary" />
                    AI Models &amp; API Keys
                  </h3>
                  <div className="flex items-center gap-2">
                    <button onClick={loadApiKeyStatus} disabled={isLoadingApiKeys}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-border hover:bg-muted disabled:opacity-60 transition-colors">
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingApiKeys ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                    <button onClick={() => setShowAddModel(!showAddModel)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        showAddModel ? 'bg-muted border border-border' : 'bg-primary text-primary-foreground hover:opacity-90'
                      }`}>
                      {showAddModel ? <X className="w-3.5 h-3.5" /> : <span className="text-base leading-none">+</span>}
                      {showAddModel ? 'Cancel' : 'Add Model'}
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <input value={modelFilter} onChange={e => setModelFilter(e.target.value)}
                    placeholder="Filter models by name or type…"
                    className="w-full pl-9 pr-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                  {modelFilter && (
                    <button onClick={() => setModelFilter('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* ---- Add Model Form (collapsible) ---- */}
              {showAddModel && (() => {
                const fieldCfg = PROVIDER_FIELD_CONFIGS[llmForm.provider_type] || DEFAULT_FIELD_CONFIG;
                return (
                <div className="bg-background border-2 border-primary/20 rounded-xl p-3 sm:p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <span className="text-base">✨</span>
                    <h4 className="text-base font-semibold">Add New AI Model</h4>
                  </div>
                  <form onSubmit={handleCreateLlm} className="space-y-4">

                    {/* Step 1: Choose provider */}
                    <div className="space-y-2">
                      <label className="text-sm font-semibold flex items-center gap-1.5">
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-xs font-bold">1</span>
                        Choose Provider
                      </label>
                      <select value={llmForm.provider_type} onChange={e => {
                        const pt = e.target.value as ProviderType;
                        const cfg = PROVIDER_FIELD_CONFIGS[pt] || DEFAULT_FIELD_CONFIG;
                        setLlmForm(f => ({
                          ...f,
                          provider_type: pt,
                          api_key_env_var: PROVIDER_KEY_HINTS[pt] || f.api_key_env_var,
                          api_version: cfg.apiVersionDefault || '',
                        }));
                      }}
                        className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring">
                        {PROVIDER_TYPES.map(pt => <option key={pt.value} value={pt.value}>{pt.label}</option>)}
                      </select>
                    </div>

                    {/* Quick-start guide */}
                    {fieldCfg.quickStartSteps.length > 0 && (
                      <div className="p-3 rounded-lg bg-blue-500/5 border border-blue-500/20">
                        <div className="flex items-start gap-2">
                          <Info className="w-4 h-4 text-blue-500 mt-0.5 shrink-0" />
                          <div className="space-y-1">
                            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">Quick Setup Guide</p>
                            <ol className="text-xs text-muted-foreground space-y-0.5 list-decimal list-inside">
                              {fieldCfg.quickStartSteps.map((step, i) => (
                                <li key={i}>{step}</li>
                              ))}
                            </ol>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Step 2: Required fields from provider portal */}
                    <div className="space-y-3">
                      <label className="text-sm font-semibold flex items-center gap-1.5">
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-xs font-bold">2</span>
                        Paste from Portal
                      </label>

                      {/* Endpoint */}
                      {(fieldCfg.endpointRequired || llmForm.provider_type === 'custom') && (
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-muted-foreground">{fieldCfg.endpointLabel}</label>
                          <input type="text" value={llmForm.api_endpoint}
                            onChange={e => setLlmForm(f => ({ ...f, api_endpoint: e.target.value }))}
                            placeholder={fieldCfg.endpointPlaceholder}
                            className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                          />
                          {fieldCfg.endpointHelp && <p className="text-xs text-muted-foreground">{fieldCfg.endpointHelp}</p>}
                        </div>
                      )}

                      {/* Deployment / Model name */}
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-muted-foreground">{fieldCfg.modelLabel}</label>
                        <input type="text" value={llmForm.model_name}
                          onChange={e => {
                            const val = e.target.value;
                            setLlmForm(f => ({
                              ...f,
                              model_name: val,
                              // Auto-fill slug and display name if empty
                              name: f.name || val.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
                              display_name: f.display_name || val,
                            }));
                          }}
                          placeholder={fieldCfg.modelPlaceholder}
                          className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                        {fieldCfg.modelHelp && <p className="text-xs text-muted-foreground">{fieldCfg.modelHelp}</p>}
                      </div>

                      {/* API Version (Azure only) */}
                      {fieldCfg.showApiVersion && (
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-muted-foreground">API Version</label>
                          <input type="text" value={llmForm.api_version}
                            onChange={e => setLlmForm(f => ({ ...f, api_version: e.target.value }))}
                            placeholder={fieldCfg.apiVersionDefault || '2024-12-01-preview'}
                            className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                          />
                        </div>
                      )}

                      {/* API Key */}
                      {fieldCfg.showApiKey && (
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-muted-foreground flex items-center gap-2">
                            <Key className="w-3.5 h-3.5" />
                            API Key
                            {encryptionAvailable && <span className="text-xs px-1.5 py-0.5 rounded bg-green-500/10 text-green-600">🔒 Encrypted</span>}
                          </label>
                          <div className="relative">
                            <input
                              type={apiKeyVisibility[-1] ? 'text' : 'password'}
                              value={llmForm.api_key}
                              onChange={e => setLlmForm(f => ({ ...f, api_key: e.target.value }))}
                              placeholder="Paste your API key here"
                              className="w-full pl-3 pr-9 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                            />
                            <button type="button"
                              onClick={() => setApiKeyVisibility(prev => ({ ...prev, [-1]: !prev[-1] }))}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                              {apiKeyVisibility[-1] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Step 3: Display info (auto-filled) */}
                    <div className="space-y-3">
                      <label className="text-sm font-semibold flex items-center gap-1.5">
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-primary-foreground text-xs font-bold">3</span>
                        Display Info
                        <span className="text-xs font-normal text-muted-foreground">(auto-filled from model name)</span>
                      </label>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-muted-foreground">Display name (shown to users)</label>
                          <input type="text" value={llmForm.display_name}
                            onChange={e => setLlmForm(f => ({ ...f, display_name: e.target.value }))}
                            placeholder="e.g. GPT-5.2 Chat"
                            className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-muted-foreground">Slug name (internal ID)</label>
                          <input type="text" value={llmForm.name}
                            onChange={e => setLlmForm(f => ({ ...f, name: e.target.value }))}
                            placeholder="e.g. gpt-5-2-chat"
                            className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Advanced settings */}
                    <details className="group">
                      <summary className="text-sm font-medium cursor-pointer text-muted-foreground hover:text-foreground transition-colors">
                        Advanced Settings
                      </summary>
                      <div className="mt-3 space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {/* Endpoint for optional providers */}
                          {!fieldCfg.endpointRequired && llmForm.provider_type !== 'custom' && (
                            <div className="space-y-1 md:col-span-2">
                              <label className="text-xs font-medium text-muted-foreground">{fieldCfg.endpointLabel} (override)</label>
                              <input type="text" value={llmForm.api_endpoint}
                                onChange={e => setLlmForm(f => ({ ...f, api_endpoint: e.target.value }))}
                                placeholder={fieldCfg.endpointPlaceholder}
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                              />
                              {fieldCfg.endpointHelp && <p className="text-xs text-muted-foreground">{fieldCfg.endpointHelp}</p>}
                            </div>
                          )}
                          <Field label="Max tokens" type="number" value={llmForm.max_tokens} onChange={v => setLlmForm(f => ({ ...f, max_tokens: v }))} />
                          <Field label="Temperature" type="number" value={llmForm.temperature} onChange={v => setLlmForm(f => ({ ...f, temperature: v }))} />
                          <div className="space-y-1">
                            <label className="text-xs font-medium text-muted-foreground">Input cost per 1M tokens ($)</label>
                            <input type="number" step="0.001" min="0" value={llmForm.input_cost_per_1m}
                              onChange={e => setLlmForm(f => ({ ...f, input_cost_per_1m: e.target.value }))}
                              placeholder="e.g. 0.15"
                              className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs font-medium text-muted-foreground">Output cost per 1M tokens ($)</label>
                            <input type="number" step="0.001" min="0" value={llmForm.output_cost_per_1m}
                              onChange={e => setLlmForm(f => ({ ...f, output_cost_per_1m: e.target.value }))}
                              placeholder="e.g. 0.60"
                              className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                          </div>
                        </div>
                        {/* Env var fallback */}
                        {fieldCfg.showApiKey && (
                          <div className="space-y-1">
                            <label className="text-xs text-muted-foreground">API key env var fallback (optional)</label>
                            <input type="text" value={llmForm.api_key_env_var}
                              onChange={e => setLlmForm(f => ({ ...f, api_key_env_var: e.target.value }))}
                              placeholder={PROVIDER_KEY_HINTS[llmForm.provider_type] || 'MY_API_KEY'}
                              className="w-full px-3 py-1.5 rounded-lg border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-ring" />
                            <p className="text-xs text-muted-foreground">
                              .env variable name as fallback if DB key is removed. Auto-filled based on provider.
                            </p>
                          </div>
                        )}
                        <div className="space-y-2">
                          <label className="text-sm font-medium">System prompt</label>
                          <textarea value={llmForm.system_prompt} onChange={e => setLlmForm(f => ({ ...f, system_prompt: e.target.value }))}
                            rows={2} placeholder="Default system prompt for this model"
                            className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-y" />
                        </div>
                        <div className="flex flex-wrap gap-4">
                          <Toggle label="Active" checked={llmForm.is_active} onChange={v => setLlmForm(f => ({ ...f, is_active: v }))} />
                          <Toggle label="Supports code" checked={llmForm.supports_code} onChange={v => setLlmForm(f => ({ ...f, supports_code: v }))} />
                          <Toggle label="Supports documents" checked={llmForm.supports_document_upload} onChange={v => setLlmForm(f => ({ ...f, supports_document_upload: v }))} />
                          <Toggle label="Supports streaming" checked={llmForm.supports_streaming} onChange={v => setLlmForm(f => ({ ...f, supports_streaming: v }))} />
                        </div>
                      </div>
                    </details>

                    <div className="flex items-center gap-2">
                      <button type="submit" disabled={isSavingLlm}
                        className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 disabled:opacity-60">
                        {isSavingLlm ? 'Creating...' : 'Create Model'}
                      </button>
                      <button type="button" onClick={() => setShowAddModel(false)}
                        className="px-4 py-2 rounded-lg border text-sm hover:bg-muted">
                        Cancel
                      </button>
                    </div>
                  </form>
                </div>
                );
              })()}

              {/* ---- Existing Model Cards ---- */}
              <div className="space-y-3">
                {isLoadingApiKeys && <p className="text-sm text-muted-foreground">Loading models...</p>}
                {apiKeyProviders
                  .filter(p => {
                    if (!modelFilter) return true;
                    const q = modelFilter.toLowerCase();
                    return p.display_name.toLowerCase().includes(q)
                      || p.model_name.toLowerCase().includes(q)
                      || p.provider_type.toLowerCase().includes(q);
                  })
                  .map(provider => {
                  const isExpanded = expandedModelId === provider.id;
                  const isEditing = editingLlmId === provider.id;
                  const fullLlm = availableLLMs.find(l => l.id === provider.id);
                  const providerLabel = PROVIDER_TYPES.find(pt => pt.value === provider.provider_type)?.label || provider.provider_type;
                  const fieldCfg = PROVIDER_FIELD_CONFIGS[provider.provider_type] || DEFAULT_FIELD_CONFIG;
                  const missingEndpoint = !fullLlm?.api_endpoint && ['azure_openai', 'azure_ai_foundry'].includes(provider.provider_type);
                  const accentColor = PROVIDER_ACCENT_COLORS[provider.provider_type] || '#94a3b8';
                  const initials = PROVIDER_INITIALS[provider.provider_type] || provider.provider_type.slice(0, 2).toUpperCase();
                  return (
                    <div
                      key={provider.id}
                      className={`bg-background rounded-xl overflow-hidden border transition-all ${missingEndpoint ? 'border-amber-500/30' : 'border-border'} ${!provider.is_active ? 'opacity-70' : ''}`}
                      style={{ borderLeft: `3px solid ${accentColor}` }}
                    >
                      {/* Card header */}
                      <div className="flex items-center gap-2 sm:gap-3 p-3 sm:p-4">
                        <button
                          type="button"
                          onClick={() => setExpandedModelId(isExpanded && !isEditing ? null : provider.id)}
                          className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 text-left"
                        >
                          {/* Provider avatar */}
                          <div
                            className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center text-[10px] sm:text-xs font-bold text-white shrink-0 shadow-sm select-none"
                            style={{ background: `linear-gradient(135deg, ${accentColor}bb, ${accentColor})` }}
                          >
                            {initials}
                          </div>
                          {/* Text info */}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="font-semibold text-sm truncate">{provider.display_name}</p>
                              {missingEndpoint && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 border border-amber-500/20 font-medium shrink-0">No endpoint</span>
                              )}
                              {!provider.is_active && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground border border-border font-medium shrink-0">Inactive</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className="text-xs text-muted-foreground font-mono truncate">{provider.model_name}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-muted/70 text-muted-foreground shrink-0 hidden sm:inline">{providerLabel}</span>
                            </div>
                          </div>
                          {/* Key status badge */}
                          <div className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium shrink-0 ${
                            provider.api_key_source === 'db'     ? 'bg-green-500/10  text-green-700  border-green-500/25' :
                            provider.api_key_source === 'env'    ? 'bg-amber-500/10  text-amber-700  border-amber-500/25' :
                            provider.api_key_source === 'ollama' ? 'bg-purple-500/10 text-purple-700 border-purple-500/25' :
                            'bg-red-500/10 text-red-600 border-red-500/25'
                          }`}>
                            {provider.api_key_source === 'db'     ? <><Shield className="w-3 h-3" /> Encrypted</> :
                             provider.api_key_source === 'env'    ? <><FileText className="w-3 h-3" /> .env</> :
                             provider.api_key_source === 'ollama' ? <>🏠 Local</> :
                             <><AlertTriangle className="w-3 h-3" /> No Key</>}
                          </div>
                          <span className={`text-muted-foreground text-[10px] transition-transform duration-200 ml-1 ${isExpanded ? 'rotate-180' : ''}`}>▼</span>
                        </button>

                        {/* Action buttons */}
                        <div className="flex items-center gap-1 shrink-0 pl-2 ml-1 border-l border-border">
                          <button
                            onClick={() => handleToggleLlm(provider.id, provider.is_active)}
                            className={`p-1.5 rounded-lg border transition-colors ${
                              provider.is_active
                                ? 'border-border hover:bg-amber-500/10 hover:border-amber-500/30 hover:text-amber-600'
                                : 'border-border hover:bg-green-500/10 hover:border-green-500/30 hover:text-green-600'
                            }`}
                            title={provider.is_active ? 'Disable model' : 'Enable model'}
                          >
                            {provider.is_active ? <ToggleLeft className="w-4 h-4" /> : <ToggleRight className="w-4 h-4" />}
                          </button>
                          <button
                            onClick={() => { isEditing ? setEditingLlmId(null) : openLlmEditor(provider.id); }}
                            className={`p-1.5 rounded-lg border transition-colors ${
                              isEditing ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'
                            }`}
                            title="Edit configuration"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* ---- Edit panel ---- */}
                      {isEditing && (
                        <div className="border-t border-border p-3 sm:p-5 space-y-4 bg-muted/5">
                          <h5 className="text-sm font-semibold flex items-center gap-1.5">
                            <Edit2 className="w-3.5 h-3.5 text-primary" /> Edit Model Configuration
                          </h5>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-muted-foreground">Display name</label>
                              <input type="text" value={llmEditForm.display_name}
                                onChange={e => setLlmEditForm(f => ({ ...f, display_name: e.target.value }))}
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-muted-foreground">{fieldCfg.modelLabel}</label>
                              <input type="text" value={llmEditForm.model_name}
                                onChange={e => setLlmEditForm(f => ({ ...f, model_name: e.target.value }))}
                                placeholder={fieldCfg.modelPlaceholder}
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring" />
                              {fieldCfg.modelHelp && <p className="text-xs text-muted-foreground">{fieldCfg.modelHelp}</p>}
                            </div>
                            <div className="space-y-1 md:col-span-2">
                              <label className="text-xs font-medium text-muted-foreground">
                                {fieldCfg.endpointLabel}
                                {fieldCfg.endpointRequired && <span className="text-amber-600 ml-1">*required</span>}
                              </label>
                              <input type="text" value={llmEditForm.api_endpoint}
                                onChange={e => setLlmEditForm(f => ({ ...f, api_endpoint: e.target.value }))}
                                placeholder={fieldCfg.endpointPlaceholder}
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring" />
                              {fieldCfg.endpointHelp && <p className="text-xs text-muted-foreground">{fieldCfg.endpointHelp}</p>}
                            </div>
                            {fieldCfg.showApiVersion && (
                              <div className="space-y-1">
                                <label className="text-xs font-medium text-muted-foreground">API Version</label>
                                <input type="text" value={llmEditForm.api_version}
                                  onChange={e => setLlmEditForm(f => ({ ...f, api_version: e.target.value }))}
                                  placeholder={fieldCfg.apiVersionDefault}
                                  className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring" />
                              </div>
                            )}
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-muted-foreground">Max tokens</label>
                              <input type="number" value={llmEditForm.max_tokens}
                                onChange={e => setLlmEditForm(f => ({ ...f, max_tokens: e.target.value }))}
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-muted-foreground">Temperature</label>
                              <input type="number" step="0.1" min="0" max="2" value={llmEditForm.temperature}
                                onChange={e => setLlmEditForm(f => ({ ...f, temperature: e.target.value }))}
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-muted-foreground">Input cost per 1M tokens ($)</label>
                              <input type="number" step="0.001" min="0" value={llmEditForm.input_cost_per_1m}
                                onChange={e => setLlmEditForm(f => ({ ...f, input_cost_per_1m: e.target.value }))}
                                placeholder="e.g. 0.15"
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-muted-foreground">Output cost per 1M tokens ($)</label>
                              <input type="number" step="0.001" min="0" value={llmEditForm.output_cost_per_1m}
                                onChange={e => setLlmEditForm(f => ({ ...f, output_cost_per_1m: e.target.value }))}
                                placeholder="e.g. 0.60"
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                            </div>
                            <div className="space-y-1 md:col-span-2">
                              <label className="text-xs font-medium text-muted-foreground">System prompt</label>
                              <textarea value={llmEditForm.system_prompt}
                                onChange={e => setLlmEditForm(f => ({ ...f, system_prompt: e.target.value }))}
                                rows={2} placeholder="Default system prompt for this model"
                                className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-y" />
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-4">
                            <Toggle label="Active" checked={llmEditForm.is_active} onChange={v => setLlmEditForm(f => ({ ...f, is_active: v }))} />
                            <Toggle label="Supports code" checked={llmEditForm.supports_code} onChange={v => setLlmEditForm(f => ({ ...f, supports_code: v }))} />
                            <Toggle label="Supports documents" checked={llmEditForm.supports_document_upload} onChange={v => setLlmEditForm(f => ({ ...f, supports_document_upload: v }))} />
                          </div>
                          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-3 border-t border-border">
                            <button onClick={() => handleDeleteLlm(provider.id)}
                              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs border border-border hover:bg-destructive/10 hover:text-destructive transition-colors">
                              <Trash2 className="w-3.5 h-3.5" /> Delete Model
                            </button>
                            <div className="flex items-center gap-2">
                              <button onClick={() => setEditingLlmId(null)}
                                className="flex-1 sm:flex-none px-4 py-2 rounded-lg border text-sm hover:bg-muted">Cancel</button>
                              <button onClick={() => handleUpdateLlm(provider.id)} disabled={isSavingLlmEdit}
                                className="flex-1 sm:flex-none px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 disabled:opacity-60">
                                {isSavingLlmEdit ? 'Saving...' : 'Save Changes'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* ---- Expanded detail panel ---- */}
                      {isExpanded && !isEditing && (
                        <div className="border-t border-border p-3 sm:p-4 space-y-3 sm:space-y-4 bg-muted/5">
                          {/* Config info grid */}
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                            {fullLlm?.api_endpoint && (
                              <div className="col-span-2 sm:col-span-3 bg-background border border-border rounded-lg p-2.5">
                                <p className="text-muted-foreground mb-1 font-medium">Endpoint</p>
                                <code className="font-mono text-foreground break-all">{fullLlm.api_endpoint}</code>
                              </div>
                            )}
                            {fullLlm?.api_version && (
                              <div className="bg-background border border-border rounded-lg p-2.5">
                                <p className="text-muted-foreground mb-1 font-medium">API Version</p>
                                <code className="font-mono">{fullLlm.api_version}</code>
                              </div>
                            )}
                            {provider.api_key_env_var && (
                              <div className="bg-background border border-border rounded-lg p-2.5">
                                <p className="text-muted-foreground mb-1 font-medium">Env Var</p>
                                <code className="font-mono">{provider.api_key_env_var}</code>
                              </div>
                            )}
                            {provider.api_key_preview && (
                              <div className="bg-background border border-border rounded-lg p-2.5">
                                <p className="text-muted-foreground mb-1 font-medium">Key Preview</p>
                                <code className="font-mono">{provider.api_key_preview}</code>
                              </div>
                            )}
                            <div className="bg-background border border-border rounded-lg p-2.5">
                              <p className="text-muted-foreground mb-1 font-medium">Max Tokens</p>
                              <span className="font-semibold">{fullLlm?.max_tokens || 4096}</span>
                            </div>
                            <div className="bg-background border border-border rounded-lg p-2.5">
                              <p className="text-muted-foreground mb-1 font-medium">Temperature</p>
                              <span className="font-semibold">{fullLlm?.temperature ?? 0.7}</span>
                            </div>
                            <div className="bg-background border border-border rounded-lg p-2.5">
                              <p className="text-muted-foreground mb-1 font-medium">Input Cost / 1M</p>
                              <span className="font-semibold text-emerald-600">${fullLlm?.input_cost_per_1m ?? 0}</span>
                            </div>
                            <div className="bg-background border border-border rounded-lg p-2.5">
                              <p className="text-muted-foreground mb-1 font-medium">Output Cost / 1M</p>
                              <span className="font-semibold text-emerald-600">${fullLlm?.output_cost_per_1m ?? 0}</span>
                            </div>
                          </div>

                          {/* Missing endpoint warning */}
                          {missingEndpoint && (
                            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30">
                              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                              <p className="text-xs text-amber-700 flex-1">Endpoint URL is missing — this model will fail. Click Edit to configure it.</p>
                              <button onClick={() => openLlmEditor(provider.id)}
                                className="text-xs font-semibold text-amber-700 underline shrink-0">Edit</button>
                            </div>
                          )}

                          {/* API key management */}
                          {provider.provider_type !== 'ollama' && (
                            <div className="space-y-3">
                              {encryptionAvailable && (
                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                  <div className="relative flex-1">
                                    <input
                                      type={apiKeyVisibility[provider.id] ? 'text' : 'password'}
                                      value={apiKeyInputs[provider.id] || ''}
                                      onChange={e => setApiKeyInputs(prev => ({ ...prev, [provider.id]: e.target.value }))}
                                      placeholder={provider.has_api_key ? 'Enter new key to rotate...' : 'Paste API key here...'}
                                      className="w-full pl-3 pr-9 py-2 rounded-lg border bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                                    />
                                    <button type="button"
                                      onClick={() => setApiKeyVisibility(prev => ({ ...prev, [provider.id]: !prev[provider.id] }))}
                                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                                      {apiKeyVisibility[provider.id] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                    </button>
                                  </div>
                                  <button
                                    onClick={() => handleSetApiKey(provider.id)}
                                    disabled={settingKeyFor === provider.id || !apiKeyInputs[provider.id]?.trim()}
                                    className="px-3 py-2 rounded-lg text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-60 whitespace-nowrap tap-target">
                                    {settingKeyFor === provider.id ? 'Saving...' : provider.api_key_source === 'db' ? 'Rotate' : 'Set Key'}
                                  </button>
                                </div>
                              )}
                              <div className="flex items-center gap-2 flex-wrap">
                                {provider.has_api_key && (
                                  <button onClick={() => handleVerifyApiKey(provider.id)}
                                    disabled={verifyingKeyFor === provider.id}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-border hover:bg-muted disabled:opacity-60 transition-colors">
                                    {verifyingKeyFor === provider.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                                    {verifyingKeyFor === provider.id ? 'Testing...' : 'Verify Key'}
                                  </button>
                                )}
                                {provider.api_key_source === 'db' && (
                                  <button onClick={() => handleDeleteApiKey(provider.id)}
                                    disabled={deletingKeyFor === provider.id}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-border hover:bg-amber-500/10 hover:text-amber-600 disabled:opacity-60 transition-colors">
                                    <Key className="w-3.5 h-3.5" />
                                    {deletingKeyFor === provider.id ? 'Removing...' : 'Remove DB Key'}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                          {provider.provider_type === 'ollama' && (
                            <p className="text-xs text-muted-foreground">Local model — no API key needed.</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {apiKeyProviders.length === 0 && !isLoadingApiKeys && (
                  <div className="text-center py-12 bg-muted/10 rounded-xl border-2 border-dashed border-border">
                    <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-3">
                      <Settings className="w-7 h-7 text-primary" />
                    </div>
                    <p className="text-base font-semibold mb-1">No AI models yet</p>
                    <p className="text-sm text-muted-foreground mb-4">Add your first model to start chatting</p>
                    <button onClick={() => setShowAddModel(true)}
                      className="px-5 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 shadow-sm">
                      Add Your First Model
                    </button>
                  </div>
                )}
                {modelFilter && apiKeyProviders.filter(p => {
                  const q = modelFilter.toLowerCase();
                  return p.display_name.toLowerCase().includes(q) || p.model_name.toLowerCase().includes(q) || p.provider_type.toLowerCase().includes(q);
                }).length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-6">No models matching &ldquo;{modelFilter}&rdquo;</p>
                )}
              </div>
            </div>
          )}

          {/* ============================================================= */}
          {/* TAB: Usage Analytics                                           */}
          {/* ============================================================= */}
          {activeTab === 'usage' && (
            <div>
              <UsageAnalytics />
            </div>
          )}

          {/* ============================================================= */}
          {/* TAB: Logs                                                      */}
          {/* ============================================================= */}
          {activeTab === 'logs' && (
            <div>
              <LogsViewer />
            </div>
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* ONBOARD MODAL — floats above everything, fully separate           */}
      {/* ================================================================= */}
      {showAddUser && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-6 px-3 pb-6 bg-black/40 backdrop-blur-sm animate-fade-in overflow-y-auto">
          <div className="w-full max-w-xl bg-card border border-border/60 rounded-2xl shadow-2xl overflow-hidden animate-scale-in">

            {/* Modal header */}
            <div className="flex items-center justify-between px-5 py-4 bg-gradient-to-r from-primary/8 to-violet-500/5 border-b border-border/60">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-primary to-primary/60 flex items-center justify-center shadow-sm shadow-primary/20">
                  <UserPlus className="w-4 h-4 text-white" />
                </div>
                <div>
                  <h4 className="text-sm font-bold">Onboard User</h4>
                  <p className="text-xs text-muted-foreground">from Active Directory</p>
                </div>
              </div>
              {/* Step progress */}
              <div className="hidden sm:flex items-center gap-1.5 mr-3">
                {[
                  { n: 1, label: 'Search',    done: searchQuery.length >= 2 },
                  { n: 2, label: 'Select',    done: !!selectedAdUser },
                  { n: 3, label: 'Configure', done: false },
                ].map(({ n, label, done }, i, arr) => (
                  <div key={n} className="flex items-center gap-1">
                    <div className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold transition-all ${
                      done ? 'bg-emerald-500/15 text-emerald-600' : 'bg-muted text-muted-foreground'
                    }`}>
                      {done ? <CheckCircle className="w-3 h-3" /> : <span className="w-3 h-3 rounded-full border border-current flex items-center justify-center text-[8px]">{n}</span>}
                      {label}
                    </div>
                    {i < arr.length - 1 && <div className="w-3 h-px bg-border" />}
                  </div>
                ))}
              </div>
              <button
                onClick={() => { setShowAddUser(false); setSearchQuery(''); setSearchResults([]); setSelectedAdUser(null); }}
                className="p-1.5 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted transition-all hover:scale-105 active:scale-95">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">

              {/* Step 1 — Search */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center shrink-0">1</span>
                  <p className="text-sm font-semibold">Search Active Directory</p>
                </div>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Name, email or username (min 2 chars)…" disabled={!isSearchAvailable}
                    className="w-full pl-9 pr-10 py-2.5 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                  {isSearching && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-muted-foreground/30 border-t-primary rounded-full animate-spin block" />
                  )}
                </div>
                {!isSearchAvailable && (
                  <p className="text-xs text-destructive flex items-center gap-1.5">
                    <AlertTriangle className="w-3 h-3" /> Azure AD search not available — configure AZURE_AD_GRAPH_ENABLED in .env.
                  </p>
                )}
                {searchQuery.trim().length >= 2 && !isSearching && searchResults.length === 0 && (
                  <p className="text-xs text-muted-foreground">No users found for &ldquo;{searchQuery.trim()}&rdquo;</p>
                )}
                {searchResults.length > 0 && (
                  <div className="border rounded-xl bg-background shadow-sm max-h-52 overflow-y-auto scrollbar-thin">
                    <div className="px-3 py-2 border-b bg-muted/40 sticky top-0">
                      <p className="text-xs font-medium text-muted-foreground">{searchResults.length} result{searchResults.length !== 1 ? 's' : ''} — click to select</p>
                    </div>
                    <div className="divide-y divide-border">
                      {searchResults.map((r, i) => {
                        const key = r.ad_id || r.email || `t-${i}`;
                        const sel = selectedAdUser?.ad_id === r.ad_id;
                        return (
                          <button key={key} type="button" onClick={() => setSelectedAdUser(r)}
                            className={`w-full text-left px-4 py-3 transition-colors ${sel ? 'bg-primary/10 ring-1 ring-inset ring-primary/30' : 'hover:bg-muted/40'}`}>
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold truncate">
                                  {r.display_name || `${r.first_name || ''} ${r.last_name || ''}`.trim() || r.username || 'Unknown'}
                                </p>
                                <p className="text-xs text-muted-foreground truncate">{r.email || r.upn || '—'}</p>
                                <div className="flex flex-wrap gap-x-3 mt-0.5">
                                  {r.department && <span className="text-xs text-muted-foreground">🏢 {r.department}</span>}
                                  {r.job_title && <span className="text-xs text-muted-foreground">💼 {r.job_title}</span>}
                                </div>
                              </div>
                              {sel && <CheckCircle className="w-4 h-4 text-primary shrink-0 mt-0.5" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Divider */}
              <div className="border-t border-border/50" />

              {/* Step 2 — Selected */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 transition-colors ${selectedAdUser ? 'bg-emerald-500 text-white' : 'bg-muted text-muted-foreground'}`}>2</span>
                  <p className="text-sm font-semibold">Selected User</p>
                </div>
                {selectedAdUser ? (
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20">
                    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white font-bold text-sm shrink-0">
                      {(selectedAdUser.display_name || selectedAdUser.username || '?').charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">{selectedAdUser.display_name || selectedAdUser.username}</p>
                      <p className="text-xs text-muted-foreground truncate">{selectedAdUser.email}</p>
                    </div>
                    <button onClick={() => setSelectedAdUser(null)} className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors shrink-0">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-border/70 bg-muted/20 text-xs text-muted-foreground">
                    No user selected yet — search and click a result above.
                  </div>
                )}
              </div>

              {/* Divider */}
              <div className="border-t border-border/50" />

              {/* Step 3 — Configure */}
              <form onSubmit={handleAddUser} className="space-y-4">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-muted text-muted-foreground text-[10px] font-bold flex items-center justify-center shrink-0">3</span>
                  <p className="text-sm font-semibold">Configure Permissions &amp; Quotas</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Role */}
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Role</label>
                    <div className="flex gap-2">
                      {(['user', 'admin'] as const).map(r => (
                        <button key={r} type="button"
                          onClick={() => { setNewRole(r); if (r === 'admin') setSelectedLLMs([]); }}
                          className={`flex-1 py-2.5 rounded-xl text-sm font-semibold border transition-all ${newRole === r
                            ? r === 'admin'
                              ? 'bg-purple-500/10 border-purple-500/40 text-purple-700 shadow-sm'
                              : 'bg-blue-500/10 border-blue-500/40 text-blue-700 shadow-sm'
                            : 'border-border hover:bg-muted'
                          }`}>
                          {r === 'admin' ? '🛡️ Admin' : '👤 User'}
                        </button>
                      ))}
                    </div>
                  </div>
                  {/* Cost Quota */}
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1">
                      <DollarSign className="w-3 h-3" /> Cost Quota (USD)
                    </label>
                    <input type="number" min="0" step="0.01" value={newCostQuota} onChange={e => setNewCostQuota(e.target.value)}
                      placeholder="Blank = unlimited"
                      className="w-full px-3 py-2.5 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                  </div>
                </div>

                {/* Session Quota */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Session Quota
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { value: newSessionQuotaDays,    set: setNewSessionQuotaDays,    unit: 'days' },
                      { value: newSessionQuotaHours,   set: setNewSessionQuotaHours,   unit: 'hrs'  },
                      { value: newSessionQuotaMinutes, set: setNewSessionQuotaMinutes, unit: 'min'  },
                    ].map(({ value, set, unit }) => (
                      <div key={unit} className="relative">
                        <input type="number" min="0" value={value} onChange={e => set(e.target.value)}
                          placeholder="0" className="w-full px-3 py-2.5 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring pr-10" />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{unit}</span>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">Leave all blank for unlimited.</p>
                </div>

                {/* Model Access */}
                {newRole === 'user' && (
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1">
                      <Settings className="w-3 h-3" /> Model Access
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto scrollbar-thin border rounded-xl p-3 bg-muted/20">
                      {availableLLMs.filter(llm => llm.has_api_key !== false).length === 0 && (
                        <p className="text-xs text-muted-foreground col-span-2">No models with API keys yet.</p>
                      )}
                      {availableLLMs.filter(llm => llm.has_api_key !== false).map(llm => (
                        <label key={llm.id} className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                          selectedLLMs.includes(llm.name) ? 'bg-primary/8 border-primary/30' : 'border-transparent hover:bg-muted/60'
                        }`}>
                          <input type="checkbox" checked={selectedLLMs.includes(llm.name)}
                            onChange={e => setSelectedLLMs(e.target.checked ? [...selectedLLMs, llm.name] : selectedLLMs.filter(n => n !== llm.name))}
                            className="text-primary" />
                          <span className="text-sm">{llm.display_name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {/* Document Converter */}
                <div className="flex items-center justify-between p-3 rounded-xl border bg-muted/20">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center shrink-0">
                      <FileText className="w-4 h-4 text-white" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">Document Converter</p>
                      <p className="text-xs text-muted-foreground">Convert documents between formats</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => setNewDocConverter(!newDocConverter)}
                    className={`relative w-11 h-6 rounded-full transition-colors ${newDocConverter ? 'bg-primary' : 'bg-muted-foreground/30'}`}>
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${newDocConverter ? 'translate-x-5' : ''}`} />
                  </button>
                </div>

                {/* Presentation Creator */}
                <div className="flex items-center justify-between p-3 rounded-xl border bg-muted/20">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-orange-500 to-rose-500 flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4 text-white" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">Presentation Creator</p>
                      <p className="text-xs text-muted-foreground">AI-powered multi-model presentations</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => setNewPresentationCreator(!newPresentationCreator)}
                    className={`relative w-11 h-6 rounded-full transition-colors ${newPresentationCreator ? 'bg-primary' : 'bg-muted-foreground/30'}`}>
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${newPresentationCreator ? 'translate-x-5' : ''}`} />
                  </button>
                </div>

                {/* Presentation Quality Tiers */}
                {newPresentationCreator && (
                  <div className="ml-11 space-y-2">
                    <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Quality Tiers</label>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        { value: 'pro', label: 'Pro', desc: 'GPT + Claude', color: 'amber' },
                        { value: 'gini_pro', label: 'Gini Pro', desc: 'Gamma AI', color: 'violet' },
                      ] as const).map(tier => {
                        const isSelected = newPresentationTiers.includes(tier.value);
                        return (
                          <button key={tier.value} type="button"
                            onClick={() => setNewPresentationTiers(prev =>
                              prev.includes(tier.value) ? prev.filter(t => t !== tier.value) : [...prev, tier.value]
                            )}
                            className={`flex items-center gap-2 p-2.5 rounded-lg border text-left transition-all ${isSelected
                              ? `bg-${tier.color}-500/10 border-${tier.color}-500/40 text-${tier.color}-600`
                              : 'border-border/40 hover:bg-muted/50 text-muted-foreground'
                            }`}>
                            <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 ${isSelected ? `border-${tier.color}-500 bg-${tier.color}-500` : 'border-muted-foreground/40'}`}>
                              {isSelected && <Check className="w-3 h-3 text-white" />}
                            </div>
                            <div>
                              <span className="text-xs font-semibold">{tier.label}</span>
                              <span className="text-[10px] opacity-70 ml-1">{tier.desc}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Cloud Automation Role */}
                <div className="p-3 rounded-xl border bg-muted/20 space-y-2">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-500 to-blue-600 flex items-center justify-center shrink-0">
                      <Cloud className="w-4 h-4 text-white" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">Cloud Automation Role</p>
                      <p className="text-xs text-muted-foreground">Access level in the Cloud Automation service</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { value: 'none', label: 'Default', desc: newRole === 'admin' ? 'cloud_admin' : 'cloud_viewer' },
                      { value: 'cloud_admin', label: 'Admin', desc: 'Full access' },
                      { value: 'cloud_operator', label: 'Operator', desc: 'Create resources' },
                      { value: 'cloud_viewer', label: 'Viewer', desc: 'Read-only' },
                    ] as const).map(opt => (
                      <button key={opt.value} type="button" onClick={() => setNewCloudRole(opt.value)}
                        className={`flex items-center gap-2 p-2.5 rounded-lg border text-left transition-all ${newCloudRole === opt.value
                          ? 'bg-sky-500/10 border-sky-500/40 text-sky-700'
                          : 'border-border/40 hover:bg-muted/50 text-muted-foreground'
                        }`}>
                        <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${newCloudRole === opt.value ? 'border-sky-500 bg-sky-500' : 'border-muted-foreground/40'}`}>
                          {newCloudRole === opt.value && <div className="w-2 h-2 rounded-full bg-white" />}
                        </div>
                        <div>
                          <span className="text-xs font-semibold">{opt.label}</span>
                          <span className="text-[10px] opacity-70 ml-1">({opt.desc})</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Submit row */}
                <div className="flex items-center gap-2.5 pt-1">
                  <button type="submit" disabled={isAdding || !selectedAdUser}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm bg-gradient-to-r from-primary to-primary/80 text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-opacity shadow-sm shadow-primary/20">
                    {isAdding
                      ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Adding…</>
                      : selectedAdUser
                        ? <><CheckCircle className="w-3.5 h-3.5" /> Onboard {(selectedAdUser.display_name || selectedAdUser.username || '').split(' ')[0]}</>
                        : <><UserPlus className="w-3.5 h-3.5" /> Select a user first</>
                    }
                  </button>
                  <button type="button"
                    onClick={() => { setShowAddUser(false); setSearchQuery(''); setSearchResults([]); setSelectedAdUser(null); }}
                    className="px-4 py-2.5 rounded-xl border text-sm font-medium hover:bg-muted transition-colors">
                    Cancel
                  </button>
                </div>
              </form>

            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small reusable bits
// ---------------------------------------------------------------------------
function Field({ label, value, onChange, placeholder, type = 'text' }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
}) {
  return (
    <div className="space-y-2">
      <label className="text-sm font-medium">{label}</label>
      <input type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="w-full px-3 py-2 rounded-lg border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="text-primary" />
      {label}
    </label>
  );
}
