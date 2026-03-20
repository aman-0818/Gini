import { useAuthStore } from '@/hooks/useAuthStore';
import { User, Sparkles, Settings } from 'lucide-react';

export function RoleSelector() {
  const { setRole } = useAuthStore();

  const handleRoleSelect = (role: 'admin' | 'user') => {
    setRole(role);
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
          <h1 className="text-2xl font-bold">GINI AIonOS</h1>
          <p className="text-muted-foreground mt-1">Select your role to continue</p>
        </div>

        {/* Role Selection Card */}
        <div className="bg-card border border-border rounded-2xl shadow-xl p-8">
          <div className="space-y-4">
            <button
              onClick={() => handleRoleSelect('admin')}
              className="w-full p-4 rounded-lg border border-border bg-background hover:bg-accent/50 transition-all flex items-center gap-3"
            >
              <Settings className="w-6 h-6 text-primary" />
              <div className="text-left">
                <h3 className="font-medium">Admin</h3>
                <p className="text-sm text-muted-foreground">Access administrative features</p>
              </div>
            </button>

            <button
              onClick={() => handleRoleSelect('user')}
              className="w-full p-4 rounded-lg border border-border bg-background hover:bg-accent/50 transition-all flex items-center gap-3"
            >
              <User className="w-6 h-6 text-primary" />
              <div className="text-left">
                <h3 className="font-medium">User</h3>
                <p className="text-sm text-muted-foreground">Access user dashboard</p>
              </div>
            </button>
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