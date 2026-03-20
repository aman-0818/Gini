import { useEffect } from 'react';
import { useAuthStore } from '@/hooks/useAuthStore';
import { LoginPage } from '@/components/auth/LoginPage';
import { ModelSelector } from '@/components/auth/ModelSelector';
import { ChatLayout } from '@/components/chat/ChatLayout';

const Index = () => {
  const { isAuthenticated, user, selectedModel, initializeAuth } = useAuthStore();

  // Initialize auth store on mount
  useEffect(() => {
    initializeAuth();
  }, [initializeAuth]);

  // Not logged in → show login page
  if (!isAuthenticated) {
    return <LoginPage />;
  }

  // Logged in but no model selected → show model selector
  if (!selectedModel) {
    return <ModelSelector />;
  }

  // Fully authenticated → show chat (with admin options if admin user)
  return <ChatLayout />;
};

export default Index;
