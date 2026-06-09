import type {
  ChatMode,
  ChatResponse,
  LLMProvider,
  ApiKeyProviderStatus,
  UploadedDocument,
  UserPermission,
  SessionInfo,
  DashboardStats,
  ConversionJob,
  ConverterFormats,
  ConverterOutputs,
  PresentationJob,
  PresentationAccessInfo,
  PresentationCreateRequest,
} from '@/types/chat';

// ---------------------------------------------------------------------------
// Base URL helper
// ---------------------------------------------------------------------------
const getApiBaseUrl = () => {
  if (typeof window !== 'undefined') {
    const origin = window.location.origin;
    // Local dev: hit Django directly
    if (origin.includes('localhost')) return 'http://localhost:8000/api';
    // Production / nginx: API is on the same origin (nginx proxies /api/ → backend)
    return `${origin}/api`;
  }
  return 'http://localhost:8000/api';
};

const API_BASE_URL = getApiBaseUrl();

// ---------------------------------------------------------------------------
// ApiService
// ---------------------------------------------------------------------------
class ApiService {
  private token: string | null = null;
  private refreshToken: string | null = null;
  private refreshPromise: Promise<string> | null = null;
  private logoutCallback: (() => void) | null = null;

  setLogoutCallback(cb: () => void) {
    this.logoutCallback = cb;
  }

  setToken(token: string) {
    this.token = token;
  }
  getToken() {
    return this.token;
  }
  setRefreshToken(token: string) {
    this.refreshToken = token;
  }

  private getHeaders(includeContentType = true): Record<string, string> {
    const h: Record<string, string> = {};
    if (includeContentType) h['Content-Type'] = 'application/json';
    if (this.token) h['Authorization'] = `Bearer ${this.token}`;
    return h;
  }

  /** Try to refresh the access token. */
  private async tryRefresh(): Promise<string> {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE_URL.replace('/api', '')}/api/token/refresh/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh: this.refreshToken }),
        });
        if (!res.ok) throw new Error('Refresh failed');
        const data = await res.json();
        this.token = data.access;
        return data.access as string;
      } finally {
        this.refreshPromise = null;
      }
    })();
    return this.refreshPromise;
  }

  async request<T>(endpoint: string, options: RequestInit = {}, retried = false): Promise<T> {
    const url = `${API_BASE_URL}${endpoint}`;
    const response = await fetch(url, {
      ...options,
      headers: { ...this.getHeaders(), ...options.headers },
    });

    // Auto-refresh on 401
    if (response.status === 401 && this.refreshToken && !retried) {
      try {
        await this.tryRefresh();
        return this.request<T>(endpoint, options, true);
      } catch {
        // Refresh token expired — force logout so user isn't stuck in a broken state
        this.logoutCallback?.();
        throw new Error('Session expired. Please log in again.');
      }
    }

    if (!response.ok) {
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        if (data?.error) throw new Error(data.error);
        if (data?.detail) throw new Error(data.detail);
        // DRF serializer validation errors come as {"non_field_errors": [...]}
        if (Array.isArray(data?.non_field_errors) && data.non_field_errors.length) {
          throw new Error(data.non_field_errors[0]);
        }
        // DRF field-level errors: {"field": ["msg"]}
        const firstKey = Object.keys(data)[0];
        if (firstKey && Array.isArray(data[firstKey]) && data[firstKey].length) {
          throw new Error(data[firstKey][0]);
        }
      } catch (e) {
        // Re-throw meaningful API errors (not the SyntaxError from trying to parse HTML)
        if (e instanceof SyntaxError) {
          throw new Error(`Server error (${response.status}). The backend may be misconfigured or a service (e.g. Redis/Celery) is unavailable.`);
        }
        if (e instanceof Error && e.message !== text) throw e;
      }
      throw new Error(`API Error: ${response.status} - ${text.slice(0, 200)}`);
    }

    if (response.status === 204) return {} as T;
    const ct = response.headers.get('content-type') || '';
    if (ct.includes('application/json')) return response.json();
    const txt = await response.text();
    return txt ? (JSON.parse(txt) as T) : ({} as T);
  }

  // -------------------------------------------------------------------------
  // Authentication
  // -------------------------------------------------------------------------
  async login(username: string, password: string) {
    const res = await this.request<{
      access: string;
      refresh: string;
      user: any;
      session: SessionInfo;
    }>('/accounts/login/', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    this.setToken(res.access);
    this.setRefreshToken(res.refresh);
    return res;
  }

  async getAzureAuthorizeUrl(state: string, codeChallenge?: string) {
    const p = new URLSearchParams({ state });
    if (codeChallenge) {
      p.set('code_challenge', codeChallenge);
      p.set('code_challenge_method', 'S256');
    }
    return this.request<{ authorize_url: string; state: string }>(
      `/accounts/azure/authorize/?${p.toString()}`
    );
  }

  async exchangeAzureCode(code: string, codeVerifier?: string) {
    const res = await this.request<{
      access: string;
      refresh: string;
      user: any;
      session: SessionInfo;
    }>('/accounts/azure/token/', {
      method: 'POST',
      body: JSON.stringify({ code, code_verifier: codeVerifier }),
    });
    this.setToken(res.access);
    this.setRefreshToken(res.refresh);
    return res;
  }

  async getAzureLogoutUrl() {
    return this.request<{ logout_url: string }>('/accounts/azure/logout/');
  }

  async getSessionStatus() {
    return this.request<SessionInfo>('/accounts/session/');
  }

  async getCurrentUser() {
    return this.request<any>('/accounts/me/');
  }

  async stopSession() {
    return this.request<{ message: string; session: SessionInfo }>(
      '/accounts/logout/',
      { method: 'POST' }
    );
  }

  // -------------------------------------------------------------------------
  // Chat
  // -------------------------------------------------------------------------
  async sendChatMessage(
    message: string,
    opts: {
      conversationId?: number;
      llmProviderId?: number;
      llmProvider?: string;
      chatMode?: ChatMode;
      documentIds?: number[];
      presentationTheme?: string;
      slideCount?: number;
    } = {},
    signal?: AbortSignal
  ) {
    const payload: Record<string, unknown> = { message };
    if (opts.conversationId) payload.conversation_id = opts.conversationId;
    if (opts.llmProviderId) payload.llm_provider_id = opts.llmProviderId;
    if (opts.llmProvider) payload.llm_provider = opts.llmProvider;
    if (opts.chatMode) payload.chat_mode = opts.chatMode;
    if (opts.documentIds?.length) payload.document_ids = opts.documentIds;
    if (opts.presentationTheme !== undefined) payload.presentation_theme = opts.presentationTheme;
    if (opts.slideCount !== undefined) payload.slide_count = opts.slideCount;

    return this.request<ChatResponse>('/admin/chat/', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    });
  }

  async retheme(messageId: number, theme: string): Promise<{ pptx_url: string; pptx_theme: string }> {
    return this.request('/admin/chat/retheme/', {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId, theme }),
    });
  }

  /** Stream a chat response via SSE. Calls onToken for each chunk, onDone when complete. */
  async streamChatMessage(
    message: string,
    opts: {
      conversationId?: number;
      llmProviderId?: number;
      llmProvider?: string;
      chatMode?: ChatMode;
      documentIds?: number[];
    } = {},
    callbacks: {
      onToken: (token: string) => void;
      onDone: (data: { conversation_id: number; token_count: number }) => void;
      onError: (error: string) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    const payload: Record<string, unknown> = { message };
    if (opts.conversationId) payload.conversation_id = opts.conversationId;
    if (opts.llmProviderId) payload.llm_provider_id = opts.llmProviderId;
    if (opts.llmProvider) payload.llm_provider = opts.llmProvider;
    if (opts.chatMode) payload.chat_mode = opts.chatMode;
    if (opts.documentIds?.length) payload.document_ids = opts.documentIds;

    const url = `${API_BASE_URL}/admin/chat/stream/`;
    const response = await fetch(url, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload),
      signal,
    });

    if (!response.ok) {
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        throw new Error(data.error || data.detail || `API Error: ${response.status}`);
      } catch (e) {
        if (e instanceof SyntaxError) throw new Error(`API Error: ${response.status}`);
        throw e;
      }
    }

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Split on double newline (SSE event separator)
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';

      for (const eventBlock of parts) {
        if (!eventBlock.trim()) continue;
        let eventType = 'message';
        let dataStr = '';
        for (const line of eventBlock.split('\n')) {
          if (line.startsWith('event: ')) eventType = line.slice(7).trim();
          else if (line.startsWith('data: ')) dataStr = line.slice(6);
        }
        if (!dataStr) continue;
        try {
          const data = JSON.parse(dataStr);
          if (eventType === 'token') callbacks.onToken(data.text ?? '');
          else if (eventType === 'done') callbacks.onDone(data);
          else if (eventType === 'error') callbacks.onError(data.error ?? 'Unknown error');
        } catch {
          // ignore malformed events
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Conversations
  // -------------------------------------------------------------------------
  async getConversations() {
    return this.request<
      Array<{
        id: number;
        title: string;
        llm_provider_name: string;
        llm_provider_display: string;
        chat_mode: ChatMode;
        created_at: string;
        updated_at: string;
        is_active: boolean;
        message_count: number;
      }>
    >('/admin/conversations/');
  }

  async getConversation(conversationId: number) {
    return this.request<{
      id: number;
      title: string;
      llm_provider_name: string;
      llm_provider_display: string;
      chat_mode: ChatMode;
      created_at: string;
      updated_at: string;
      is_active: boolean;
      messages: Array<{
        id: number;
        role: string;
        content: string;
        token_count: number;
        created_at: string;
      }>;
      message_count: number;
    }>(`/admin/conversations/${conversationId}/`);
  }

  async updateConversationTitle(conversationId: number, title: string) {
    return this.request(`/admin/conversations/${conversationId}/`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    });
  }

  async deleteConversation(conversationId: number) {
    return this.request(`/admin/conversations/${conversationId}/`, {
      method: 'DELETE',
    });
  }

  // -------------------------------------------------------------------------
  // LLM Providers
  // -------------------------------------------------------------------------
  async getLLMProviders() {
    return this.request<LLMProvider[]>('/admin/llm-providers/');
  }

  async createLLMProvider(payload: Partial<LLMProvider>) {
    return this.request<LLMProvider>('/admin/llm-providers/create/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateLLMProvider(id: number, payload: Partial<LLMProvider>) {
    return this.request<LLMProvider>(`/admin/llm-providers/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  async deleteLLMProvider(id: number) {
    return this.request(`/admin/llm-providers/${id}/`, { method: 'DELETE' });
  }

  // -------------------------------------------------------------------------
  // API Key Management (encrypted storage)
  // -------------------------------------------------------------------------
  async getApiKeyStatus() {
    return this.request<{
      encryption_available: boolean;
      providers: ApiKeyProviderStatus[];
    }>('/admin/api-keys/');
  }

  async setApiKey(providerId: number, apiKey: string) {
    return this.request<{ message: string; api_key_source: string; api_key_preview: string }>(
      `/admin/api-keys/${providerId}/set/`,
      { method: 'POST', body: JSON.stringify({ api_key: apiKey }) },
    );
  }

  async deleteApiKey(providerId: number) {
    return this.request<{ message: string; api_key_source: string; has_api_key: boolean }>(
      `/admin/api-keys/${providerId}/delete/`,
      { method: 'DELETE' },
    );
  }

  async verifyApiKey(providerId: number) {
    return this.request<{ status: string; message: string }>(
      `/admin/api-keys/${providerId}/verify/`,
      { method: 'POST' },
    );
  }

  async migrateApiKeysFromEnv() {
    return this.request<{
      migrated: string[];
      skipped: { name: string; reason: string }[];
      errors: { name: string; error: string }[];
      message: string;
    }>('/admin/api-keys/migrate/', { method: 'POST' });
  }

  // -------------------------------------------------------------------------
  // User Permissions (per-model quotas)
  // -------------------------------------------------------------------------
  async getMyPermissions() {
    return this.request<UserPermission[]>('/admin/permissions/me/');
  }

  async getUserPermissions(userId: number) {
    return this.request<UserPermission[]>(`/admin/users/${userId}/permissions/`);
  }

  async setUserPermission(
    userId: number,
    payload: { llm_provider_id: number; quota_minutes?: number | null; is_active?: boolean }
  ) {
    return this.request<UserPermission>(`/admin/users/${userId}/permissions/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // -------------------------------------------------------------------------
  // Documents
  // -------------------------------------------------------------------------
  async uploadDocument(file: File) {
    const formData = new FormData();
    formData.append('file', file);
    const url = `${API_BASE_URL}/admin/documents/upload/`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: this.token ? `Bearer ${this.token}` : '' },
      body: formData,
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Upload failed: ${text}`);
    }
    return response.json() as Promise<UploadedDocument>;
  }

  async getDocuments() {
    return this.request<UploadedDocument[]>('/admin/documents/');
  }

  // -------------------------------------------------------------------------
  // Usage & Stats
  // -------------------------------------------------------------------------
  async getMyUsage() {
    return this.request<{
      totals: {
        total_prompt_tokens: number | null;
        total_completion_tokens: number | null;
        total_tokens: number | null;
        total_cost: number | null;
      };
      by_provider: Array<{
        provider: string;
        total_tokens: number;
        total_cost: number;
      }>;
    }>('/admin/usage/me/');
  }

  async getAdminUsage() {
    return this.request<{
      totals: { total_tokens: number | null; total_cost: number | null };
      by_user: Array<{
        user__username: string;
        user__email: string | null;
        total_tokens: number;
        total_cost: number;
      }>;
      by_model: Array<{
        provider: string;
        model_name?: string;
        total_tokens: number;
        total_cost: number;
      }>;
    }>('/admin/usage/admin/');
  }

  async getUsageAnalytics(params?: { days?: number; start?: string; end?: string }) {
    const p = new URLSearchParams();
    if (params?.days) p.set('days', String(params.days));
    if (params?.start) p.set('start', params.start);
    if (params?.end) p.set('end', params.end);
    const qs = p.toString() ? `?${p.toString()}` : '';
    return this.request<any>(`/admin/usage/analytics/${qs}`);
  }

  async getDashboardStats() {
    return this.request<DashboardStats>('/admin/dashboard/stats/');
  }

  // -------------------------------------------------------------------------
  // Admin — User Management
  // -------------------------------------------------------------------------
  async getUsers() {
    return this.request<
      Array<{
        id: number;
        username: string;
        email: string;
        first_name: string;
        last_name: string;
        role: string;
        ad_id: string | null;
        is_active: boolean;
        date_joined: string;
        llm_permissions: string[];
        model_quotas?: Array<{
          provider_id: number;
          provider_name: string;
          provider_display_name: string;
          quota_minutes: number | null;
          used_seconds: number;
          remaining_seconds: number | null;
          is_active: boolean;
        }>;
        session_quota_minutes?: number | null;
        session_used_seconds?: number;
        session_remaining_seconds?: number | null;
        session_started_at?: string | null;
      }>
    >('/admin/users/');
  }

  async searchAdUsers(query: string) {
    return this.request<{
      results: Array<{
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
      }>;
    }>('/admin/users/search/', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
  }

  async syncAdUser(
    identifier: string,
    role: 'admin' | 'user',
    opts: {
      llmPermissions?: string[];
      sessionQuotaMinutes?: number | null;
      costQuotaUsd?: number | null;
      modelQuotas?: Array<{
        provider_id: number;
        quota_minutes: number | null;
      }>;
      hasDocumentConverter?: boolean;
      hasPresentationCreator?: boolean;
      presentationQualityTiers?: string[];
      cloudRole?: 'none' | 'cloud_admin' | 'cloud_operator' | 'cloud_viewer';
    } = {}
  ) {
    const payload: Record<string, unknown> = { ad_id: identifier, role };
    if (opts.llmPermissions?.length) payload.llm_permissions = opts.llmPermissions;
    if (opts.sessionQuotaMinutes !== undefined)
      payload.session_quota_minutes = opts.sessionQuotaMinutes;
    if (opts.costQuotaUsd !== undefined)
      payload.cost_quota_usd = opts.costQuotaUsd;
    if (opts.modelQuotas?.length) payload.model_quotas = opts.modelQuotas;
    if (opts.hasDocumentConverter !== undefined)
      payload.has_document_converter = opts.hasDocumentConverter;
    if (opts.hasPresentationCreator !== undefined)
      payload.has_presentation_creator = opts.hasPresentationCreator;
    if (opts.presentationQualityTiers !== undefined)
      payload.presentation_quality_tiers = opts.presentationQualityTiers;
    if (opts.cloudRole !== undefined)
      payload.cloud_role = opts.cloudRole;

    return this.request<{ message: string; user: any }>('/admin/users/sync/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateUser(
    userId: number,
    payload: {
      is_active?: boolean;
      role?: 'admin' | 'user';
      llm_permissions?: string[];
      session_quota_minutes?: number | null;
      cost_quota_usd?: number | null;
      has_document_converter?: boolean;
      has_presentation_creator?: boolean;
      presentation_quality_tiers?: string[];
      model_quotas?: Array<{
        provider_id: number;
        quota_minutes: number | null;
        is_active?: boolean;
      }>;
    }
  ) {
    return this.request<{ message: string; user: any }>(`/admin/users/${userId}/`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  async updateUserCloudRole(
    userId: number,
    cloudRole: 'none' | 'cloud_admin' | 'cloud_operator' | 'cloud_viewer'
  ) {
    return this.request<{ message: string; user_id: number; username: string; cloud_role: string }>(
      `/accounts/users/${userId}/cloud-role/`,
      {
        method: 'PATCH',
        body: JSON.stringify({ cloud_role: cloudRole }),
      }
    );
  }

  async deleteUser(userId: number) {
    return this.request<{ message: string }>(`/admin/users/${userId}/`, {
      method: 'DELETE',
    });
  }

  // -------------------------------------------------------------------------
  // Logs
  // -------------------------------------------------------------------------
  async getSignInLogs(params?: { page?: number; page_size?: number }) {
    const p = new URLSearchParams();
    if (params?.page) p.set('page', String(params.page));
    if (params?.page_size) p.set('page_size', String(params.page_size));
    const qs = p.toString() ? `?${p.toString()}` : '';
    return this.request<{ count: number; results: any[] }>(
      `/admin/logs/signin/${qs}`
    );
  }

  async getAuditLogs(params?: { page?: number; page_size?: number }) {
    const p = new URLSearchParams();
    if (params?.page) p.set('page', String(params.page));
    if (params?.page_size) p.set('page_size', String(params.page_size));
    const qs = p.toString() ? `?${p.toString()}` : '';
    return this.request<{ count: number; results: any[] }>(
      `/admin/logs/audit/${qs}`
    );
  }

  async getLogStats() {
    return this.request<any>('/admin/logs/stats/');
  }

  async getLLMUsageLogs(params?: {
    page?: number;
    page_size?: number;
    provider?: string;
    username?: string;
  }) {
    const p = new URLSearchParams();
    if (params?.page) p.set('page', String(params.page));
    if (params?.page_size) p.set('page_size', String(params.page_size));
    if (params?.provider) p.set('provider', params.provider);
    if (params?.username) p.set('username', params.username);
    const qs = p.toString() ? `?${p.toString()}` : '';
    return this.request<{ count: number; results: any[] }>(
      `/admin/logs/llm/${qs}`
    );
  }

  async getAdminUsageLogs(params?: {
    limit?: number;
    offset?: number;
    provider?: string;
    username?: string;
    model?: string;
    start?: string;
    end?: string;
  }) {
    const p = new URLSearchParams();
    if (params) {
      if (params.limit !== undefined) p.set('limit', String(params.limit));
      if (params.offset !== undefined) p.set('offset', String(params.offset));
      if (params.provider) p.set('provider', params.provider);
      if (params.username) p.set('username', params.username);
      if (params.model) p.set('model', params.model);
      if (params.start) p.set('start', params.start);
      if (params.end) p.set('end', params.end);
    }
    const qs = p.toString() ? `?${p.toString()}` : '';
    return this.request<{ count: number; results: any[] }>(`/admin/logs/llm/${qs}`);
  }

  // -------------------------------------------------------------------------
  // Document Converter
  // -------------------------------------------------------------------------
  async checkConverterAccess() {
    return this.request<{ has_access: boolean }>('/admin/converter/access/');
  }

  async getConverterFormats() {
    return this.request<ConverterFormats>('/admin/converter/formats/');
  }

  async getConverterOutputs(inputFormat: string) {
    return this.request<ConverterOutputs>('/admin/converter/outputs/', {
      method: 'POST',
      body: JSON.stringify({ input_format: inputFormat }),
    });
  }

  async convertDocument(file: File, targetFormat: string, quality: string = 'high') {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('target_format', targetFormat);
    formData.append('quality', quality);
    
    const url = `${API_BASE_URL}/admin/converter/convert/`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: this.token ? `Bearer ${this.token}` : '' },
      body: formData,
    });
    
    if (!response.ok) {
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        throw new Error(data.error || 'Conversion failed');
      } catch {
        throw new Error(`Conversion failed: ${text}`);
      }
    }
    
    return response.json() as Promise<{ success: boolean; job: ConversionJob }>;
  }

  async getConverterHistory() {
    return this.request<{ conversions: ConversionJob[] }>('/admin/converter/history/');
  }

  async deleteConversion(jobId: number) {
    return this.request<{ success: boolean }>(`/admin/converter/${jobId}/`, {
      method: 'DELETE',
    });
  }

  // -------------------------------------------------------------------------
  // Presentation Creator
  // -------------------------------------------------------------------------
  async checkPresentationAccess() {
    return this.request<PresentationAccessInfo>('/admin/presentations/access/');
  }

  async generatePresentationOutline(data: {
    prompt: string;
    slide_count?: number;
    theme?: string;
    document_ids?: number[];
  }) {
    return this.request<{ outline: string; suggestions: string[]; model_used: string }>(
      '/admin/presentations/outline/',
      { method: 'POST', body: JSON.stringify(data) },
    );
  }

  async createPresentation(data: PresentationCreateRequest) {
    return this.request<{ job: PresentationJob }>('/admin/presentations/create/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getPresentationStatus(jobId: number) {
    return this.request<{ job: PresentationJob }>(`/admin/presentations/${jobId}/status/`);
  }

  async getPresentationHistory() {
    return this.request<{ presentations: PresentationJob[] }>('/admin/presentations/history/');
  }

  /**
   * Download a presentation.
   * - Pro tier: backend streams binary → returns { blob, filename }
   * - Gini Pro tier: backend returns JSON → returns { download_url, title }
   */
  async downloadPresentation(
    jobId: number,
  ): Promise<{ blob: Blob; filename: string } | { download_url: string; title: string }> {
    const url = `${API_BASE_URL}/admin/presentations/${jobId}/download/`;
    const response = await fetch(url, {
      headers: {
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
    });

    if (!response.ok) {
      const text = await response.text();
      let msg = `Download failed (${response.status})`;
      try {
        const data = JSON.parse(text);
        if (data?.error) msg = data.error;
      } catch { /* HTML error page — use generic message */ }
      throw new Error(msg);
    }

    const ct = response.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      // Gini Pro — JSON with download_url
      return response.json() as Promise<{ download_url: string; title: string }>;
    }

    // Pro — binary PPTX stream
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
    const filename = match?.[1]?.replace(/['"]/g, '') || 'presentation.pptx';
    const blob = await response.blob();
    return { blob, filename };
  }

  async deletePresentation(jobId: number) {
    return this.request<{ success: boolean }>(`/admin/presentations/${jobId}/`, {
      method: 'DELETE',
    });
  }

  async rethemePresentation(jobId: number, theme: string) {
    return this.request<{ job: PresentationJob }>(`/admin/presentations/${jobId}/retheme/`, {
      method: 'POST',
      body: JSON.stringify({ theme }),
    });
  }

  // -------------------------------------------------------------------------
  // Gamma API Key Management
  // -------------------------------------------------------------------------
  async getGammaStatus() {
    return this.request<{
      configured: boolean;
      source: 'db' | 'env' | 'none';
      key_preview: string;
      status: { available: boolean; message: string };
    }>('/admin/gamma/status/');
  }

  async setGammaApiKey(apiKey: string) {
    return this.request<{ message: string; key_preview: string; source: string }>('/admin/gamma/set/', {
      method: 'POST',
      body: JSON.stringify({ api_key: apiKey }),
    });
  }

  async deleteGammaApiKey() {
    return this.request<{ message: string; deleted: boolean }>('/admin/gamma/delete/', {
      method: 'DELETE',
    });
  }

  // -------------------------------------------------------------------------
  // Cloud-automation Notifications (admin bell)
  // -------------------------------------------------------------------------
  async getCloudNotifications(unreadOnly = false) {
    const q = unreadOnly ? '?unread_only=true' : '';
    return this.request<{
      notifications: CloudNotification[];
      unread_count: number;
    }>(`/admin/cloud-notifications/${q}`);
  }

  async markCloudNotificationRead(id: number) {
    return this.request<{ status: string; id?: number }>(`/admin/cloud-notifications/${id}/read/`, {
      method: 'PATCH',
    });
  }

  async markAllCloudNotificationsRead() {
    return this.request<{ status: string }>('/admin/cloud-notifications/0/read/', {
      method: 'PATCH',
    });
  }
}

export interface CloudNotification {
  id: number;
  source: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'error';
  request_id: number | null;
  resource_type: string;
  resource_name: string;
  requested_by: string;
  action: string;
  is_read: boolean;
  created_at: string;
}

export const apiService = new ApiService();
