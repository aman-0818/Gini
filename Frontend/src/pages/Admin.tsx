import { useEffect } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/hooks/useAuthStore';
import { LoginPage } from '@/components/auth/LoginPage';
import { ModelSelector } from '@/components/auth/ModelSelector';
import { AdminPanel } from '@/components/auth/AdminPanel';

const Admin = () => {
  const navigate = useNavigate();
  const { isAuthenticated, selectedModel, initializeAuth, getRole } = useAuthStore();

  useEffect(() => {
    initializeAuth();
  }, [initializeAuth]);

  if (!isAuthenticated) {
    return <LoginPage />;
  }

  if (!selectedModel) {
    return <ModelSelector />;
  }

  if (getRole() !== 'admin') {
    return <Navigate to="/" replace />;
  }

  return <AdminPanel variant="page" onClose={() => navigate('/')} />;
};

export default Admin;
