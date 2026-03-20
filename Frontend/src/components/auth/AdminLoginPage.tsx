import { useState } from 'react';
import { useAuthStore } from '@/hooks/useAuthStore';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';

export function AdminLoginPage() {
  const { startAzureLogin, login, setRole } = useAuthStore();
  const [showLocalAdmin, setShowLocalAdmin] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleAzureLogin = async () => {
    setError('');
    setIsLoading(true);

    try {
      await startAzureLogin();
    } catch (error) {
      setError('Azure AD login failed. Please try again.');
      console.error('Azure login error:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleLocalAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);

    try {
      const result = await login(username, password);
      if (!result.success) {
        setError(result.error || 'Invalid admin username or password');
      }
    } catch (error) {
      setError('Local admin login failed. Please try again.');
      console.error('Local admin login error:', error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-background to-accent/30 p-4">
      <div className="w-full max-w-md">
        {/* Logo/Brand */}
        <div className="text-center mb-8">
          <div className="w-24 h-24 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <img
  src="/favicon.png"
  alt="My Logo"
  className="w-50 h-30"
  onError={(e) => {
    console.log('Image failed to load');
    e.currentTarget.style.display = 'none';
  }}
/>

          </div>
          <h1 className="text-2xl font-bold">Admin Login</h1>
          <p className="text-muted-foreground mt-1">Sign in as administrator</p>
        </div>

        {/* Back Button */}
        <button
          onClick={() => setRole(null)}
          className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to role selection
        </button>

        {/* Login Card */}
        <div className="bg-card border border-border rounded-2xl shadow-xl p-8">
          <div className="space-y-5">
            {/* Error Message */}
            {error && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-destructive/10 text-destructive text-sm animate-fade-in">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleAzureLogin}
              disabled={isLoading}
              className={cn(
                "w-full py-2.5 rounded-lg font-medium text-sm transition-all",
                "bg-primary text-primary-foreground",
                "hover:opacity-90 active:scale-[0.98]",
                "disabled:opacity-60 disabled:cursor-not-allowed"
              )}
            >
              {isLoading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="w-4 h-4 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin" />
                  Redirecting...
                </span>
              ) : (
                'Sign in with AIonOS SSO'
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowLocalAdmin((prev) => !prev)}
              className="w-full text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              {showLocalAdmin ? 'Hide local admin login' : 'Use local admin login'}
            </button>

            {showLocalAdmin && (
              <form onSubmit={handleLocalAdminLogin} className="space-y-4">
                <div className="space-y-2">
                  <label htmlFor="admin-username" className="text-sm font-medium">
                    Admin Username
                  </label>
                  <input
                    id="admin-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter admin username"
                    className="w-full px-4 py-2.5 rounded-lg border bg-background text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent transition-all"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="admin-password" className="text-sm font-medium">
                    Admin Password
                  </label>
                  <input
                    id="admin-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter admin password"
                    className="w-full px-4 py-2.5 rounded-lg border bg-background text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent transition-all"
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLoading}
                  className={cn(
                    "w-full py-2.5 rounded-lg font-medium text-sm transition-all",
                    "bg-muted text-foreground",
                    "hover:opacity-90 active:scale-[0.98]",
                    "disabled:opacity-60 disabled:cursor-not-allowed"
                  )}
                >
                  {isLoading ? 'Signing in...' : 'Sign in as Admin'}
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Footer */}
        <p className="text-center text-xs text-muted-foreground mt-6">
          designed by Aionos
        </p>
      </div>
    </div>
  );
}
