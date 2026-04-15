import { useAuthStore } from '@/hooks/useAuthStore';
import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, User, Lock, LogIn, Globe, Bot, Zap, FileText, Code, ShieldCheck, Book, Presentation } from 'lucide-react';
import './LoginPage.css';

const FEATURES = [
  { icon: Bot,        color: '#818cf8', bg: 'rgba(129,140,248,.12)', title: 'Multi-LLM Access',       text: 'Anthropic, OpenAI, Gamma & more from one platform.' },
  { icon: Zap,        color: '#fbbf24', bg: 'rgba(251,191,36,.12)',  title: 'Real-time Streaming',    text: 'Lightning-fast AI with live streaming output.' },
  { icon: FileText,   color: '#f87171', bg: 'rgba(248,113,113,.12)', title: 'Document Intelligence',  text: 'Upload PDFs, DOCX, XLSX and chat with files.' },
  { icon: Code,       color: '#38bdf8', bg: 'rgba(56,189,248,.12)',  title: 'Code & Creativity',      text: 'Generate code, summarise content, brainstorm.' },
  { icon: ShieldCheck,color: '#34d399', bg: 'rgba(52,211,153,.12)',  title: 'Enterprise Security',    text: 'Azure AD integration with full audit logging.' },
  { icon: Book,       color: '#d37334', bg: 'rgba(52,211,153,.12)',  title: 'Document Converter',    text: 'Convert documents to different formats with AI assistance.' },
  { icon: Presentation,color: '#d3349e', bg: 'rgba(52,211,153,.12)',  title: 'Presentation Creator',    text: 'Create stunning presentations with AI assistance.' },
];

export function LoginPage() {
  const navigate = useNavigate();
  const { startAzureLogin, login } = useAuthStore();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError]       = useState('');
  const [isLoginLoading, setIsLoginLoading] = useState(false);
  const [isSsoLoading,   setIsSsoLoading]   = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const handleAzureLogin = async () => {
    setError(''); setIsSsoLoading(true);
    try { await startAzureLogin(); }
    catch { if (mountedRef.current) { setError('Azure AD login failed. Please try again.'); setIsSsoLoading(false); } }
  };

  const handleLocalLogin = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!username.trim()) { setError('Username is required'); return; }
    if (!password.trim()) { setError('Password is required'); return; }
    setIsLoginLoading(true);
    try {
      const result = await login(username, password);
      if (result.success) {
        // Login succeeded - redirect to dashboard
        if (mountedRef.current) {
          navigate('/');
        }
      } else if (!result.success && mountedRef.current) {
        if (result.error?.toLowerCase().includes('azure ad') || result.error?.toLowerCase().includes('sso')) {
          setError(''); setIsSsoLoading(true); setIsLoginLoading(false);
          try { await startAzureLogin(); return; }
          catch { if (mountedRef.current) { setError('Azure AD login failed. Please try the SSO button.'); setIsSsoLoading(false); } return; }
        }
        setError(result.error || 'Invalid username or password');
        setIsLoginLoading(false);
      }
    } catch { if (mountedRef.current) { setError('Login failed. Please try again.'); setIsLoginLoading(false); } }
  };

  return (
    <div className="lp-root">
      {/* ─────────────── Left — Brand Panel ─────────────── */}
      <div className="lp-brand">
        {/* dot-grid */}
        <div className="lp-dots" />
        {/* ambient orbs */}
        <div className="lp-orb lp-orb-teal" />
        <div className="lp-orb lp-orb-violet" />
        <div className="lp-orb lp-orb-rose" />

        <div className="lp-brand-inner">
          {/* ── AionosGini Logo ── */}
          <div className="lp-logo-wrap">
            <img src="/aionos-logo.svg" alt="Aionos" className="lp-logo-img" />
            <div className="lp-logo-text">
              <span className="lp-logo-aionos">Aionos</span><span className="lp-logo-gini">Gini</span>
            </div>
          </div>

          <p className="lp-tagline">Your enterprise AI workspace</p>

          {/* ── Feature list ── */}
          <ul className="lp-features">
            {FEATURES.map((f, i) => {
              const Icon = f.icon;
              return (
                <li key={i} className="lp-feature">
                  <div className="lp-feat-icon" style={{ background: f.bg, color: f.color }}>
                    <Icon size={16} />
                  </div>
                  <div>
                    <strong className="lp-feat-title">{f.title}</strong>
                    <span className="lp-feat-desc">{f.text}</span>
                  </div>
                </li>
              );
            })}
          </ul>

          <p className="lp-brand-footer">
            <span className="lp-footer-dot" />
            Internal Use Only &nbsp;·&nbsp; Aionos India
          </p>
        </div>
      </div>

      {/* ─────────────── Right — Login Panel ─────────────── */}
      <div className="lp-form-side">
        <div className="lp-card">

          {/* Mobile-only logo */}
          <div className="lp-mobile-logo">
            <img src="/aionos-logo.svg" alt="Aionos" className="lp-logo-img-sm" />
            <span className="lp-logo-aionos">Aionos</span><span className="lp-logo-gini">Gini</span>
          </div>

          {/* Card header */}
          <div className="lp-card-head">
            <h2 className="lp-card-title">Welcome back</h2>
            <p className="lp-card-sub">Sign in to access your AI workspace</p>
          </div>

          {/* Form */}
          <form onSubmit={handleLocalLogin} className="lp-form">
            <div className="lp-field">
              <label htmlFor="lp-username" className="lp-label">Username</label>
              <div className="lp-input-wrap">
                <User size={15} className="lp-field-icon" />
                <input
                  id="lp-username"
                  type="text"
                  className="lp-input"
                  placeholder="Enter your username"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  autoComplete="username"
                />
              </div>
            </div>

            <div className="lp-field">
              <label htmlFor="lp-password" className="lp-label">Password</label>
              <div className="lp-input-wrap">
                <Lock size={15} className="lp-field-icon" />
                <input
                  id="lp-password"
                  type="password"
                  className="lp-input"
                  placeholder="Enter your password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  autoComplete="current-password"
                />
              </div>
            </div>

            {error && (
              <div className="lp-error">
                <AlertCircle size={14} />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" className="lp-btn-primary" disabled={isLoginLoading}>
              {isLoginLoading
                ? <><span className="lp-spinner" /> Signing in…</>
                : <><LogIn size={15} /> Sign in</>}
            </button>

            <div className="lp-divider"><span>or continue with</span></div>

            <button
              type="button"
              className="lp-btn-sso"
              disabled={isSsoLoading}
              onClick={handleAzureLogin}
            >
              {isSsoLoading
                ? <><span className="lp-spinner lp-spinner-dark" /> Redirecting…</>
                : <>
                    <Globe size={15} />
                    Sign in with Azure AD
                  </>}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
