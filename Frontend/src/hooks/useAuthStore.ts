import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { apiService } from '@/lib/api';
import type { SessionInfo } from '@/types/chat';

interface User {
  id: number;
  username: string;
  email: string;
  role: 'admin' | 'user';
  is_superuser?: boolean;
  has_document_converter?: boolean;
}

const parseApiError = (error: any) => {
  const raw = error?.message;
  if (!raw || typeof raw !== 'string') return 'Request failed';
  const parts = raw.split(' - ');
  if (parts.length >= 2) {
    const payload = parts.slice(1).join(' - ');
    try {
      const parsed = JSON.parse(payload);
      if (parsed?.error) return parsed.error;
    } catch { /* use raw */ }
  }
  return raw;
};

interface AuthState {
  isAuthenticated: boolean;
  user: User | null;
  token: string | null;
  refreshToken: string | null;
  username: string | null;
  role: 'admin' | 'user' | null;
  /** Provider ID (number) or name (string kept for compat). */
  selectedModel: string | null;
  selectedModelId: number | null;
  session: SessionInfo | null;
  login: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  startAzureLogin: () => Promise<void>;
  exchangeAzureCode: (code: string, state?: string | null) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  setSelectedModel: (model: string, modelId?: number) => void;
  setRole: (role: 'admin' | 'user') => void;
  initializeAuth: () => void;
  getRole: () => 'admin' | 'user' | null;
  refreshSession: () => Promise<void>;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      isAuthenticated: false,
      user: null,
      token: null,
      refreshToken: null,
      username: null,
      role: null,
      selectedModel: null,
      selectedModelId: null,
      session: null,

      login: async (username: string, password: string) => {
        try {
          const response = await apiService.login(username, password);
          const user: User = {
            id: response.user.id,
            username: response.user.username,
            email: response.user.email,
            role: response.user.role,
            is_superuser: response.user.is_superuser,
            has_document_converter: response.user.has_document_converter,
          };
          set({
            isAuthenticated: true,
            user,
            token: response.access,
            refreshToken: response.refresh,
            username: user.username,
            role: user.role,
            session: response.session,
          });
          return { success: true };
        } catch (error: any) {
          console.error('Login failed:', error);
          return { success: false, error: parseApiError(error) };
        }
      },

      startAzureLogin: async () => {
        const stateBytes = new Uint8Array(16);
        crypto.getRandomValues(stateBytes);
        const state = Array.from(stateBytes, (b) => b.toString(16).padStart(2, '0')).join('');

        const codeVerifierBytes = new Uint8Array(32);
        crypto.getRandomValues(codeVerifierBytes);
        const codeVerifier = Array.from(codeVerifierBytes, (b) => b.toString(16).padStart(2, '0')).join('');

        const encoder = new TextEncoder();
        const digest = await crypto.subtle.digest('SHA-256', encoder.encode(codeVerifier));
        const challengeBytes = Array.from(new Uint8Array(digest));
        const base64 = btoa(String.fromCharCode(...challengeBytes));
        const codeChallenge = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

        localStorage.setItem('azure_auth_state', state);
        localStorage.setItem('azure_auth_code_verifier', codeVerifier);
        const response = await apiService.getAzureAuthorizeUrl(state, codeChallenge);
        window.location.href = response.authorize_url;
      },

      exchangeAzureCode: async (code: string, state?: string | null) => {
        try {
          const storedState = localStorage.getItem('azure_auth_state');
          if (state && storedState && state !== storedState) throw new Error('Invalid login state');
          const codeVerifier = localStorage.getItem('azure_auth_code_verifier') || undefined;
          const response = await apiService.exchangeAzureCode(code, codeVerifier);

          const user: User = {
            id: response.user.id,
            username: response.user.username,
            email: response.user.email,
            role: response.user.role,
            is_superuser: response.user.is_superuser,
            has_document_converter: response.user.has_document_converter,
          };

          set({
            isAuthenticated: true,
            user,
            token: response.access,
            refreshToken: response.refresh,
            username: user.username,
            role: user.role,
            session: response.session,
          });
          apiService.setToken(response.access);
          if (response.refresh) apiService.setRefreshToken(response.refresh);
          localStorage.removeItem('azure_auth_state');
          localStorage.removeItem('azure_auth_code_verifier');
          return { success: true };
        } catch (error: any) {
          console.error('Azure login failed:', error);
          return { success: false, error: parseApiError(error) };
        }
      },

      logout: async () => {
        try {
          await apiService.stopSession();
        } catch (error) {
          console.error('Failed to stop session:', error);
        }
        apiService.setToken('');
        set({
          isAuthenticated: false,
          user: null,
          token: null,
          refreshToken: null,
          username: null,
          role: null,
          selectedModel: null,
          selectedModelId: null,
          session: null,
        });
      },

      setSelectedModel: (model, modelId) =>
        set({ selectedModel: model, selectedModelId: modelId ?? null }),
      setRole: (role) => set({ role }),

      initializeAuth: () => {
        const { token, refreshToken } = get();
        if (token) {
          apiService.setToken(token);
          if (refreshToken) apiService.setRefreshToken(refreshToken);
          set({ isAuthenticated: true });
          get().refreshSession();
        }
      },

      getRole: () => get().user?.role || null,

      refreshSession: async () => {
        try {
          const session = await apiService.getSessionStatus();
          set({ session });
        } catch (error) {
          console.error('Failed to refresh session status:', error);
        }
      },
    }),
    {
      name: 'auth-storage',
      partialize: (state) => ({
        token: state.token,
        refreshToken: state.refreshToken,
        user: state.user,
        username: state.username,
        role: state.role,
        selectedModel: state.selectedModel,
        selectedModelId: state.selectedModelId,
        session: state.session,
      }),
    }
  )
);
