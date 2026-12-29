import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { authAPI, setAuthToken } from '../services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionNotice, setSessionNotice] = useState('');

  const refreshUser = useCallback(async () => {
    try {
      const res = await authAPI.me();
      setUser(res.data.user || null);
      setSessionNotice('');
    } catch (err) {
      const status = err?.response?.status;
      setAuthToken(null);
      setUser(null);
      if (status === 502 || status === 503) {
        setSessionNotice(
          err?.response?.data?.error ||
            'Backend or database service is temporarily unavailable. Please verify the server is running.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    const handleSessionExpired = () => {
      setAuthToken(null);
      setUser(null);
      setSessionNotice('Your session expired. Please sign in again to view your bookings.');
    };
    window.addEventListener('railconnect:session-expired', handleSessionExpired);
    return () => window.removeEventListener('railconnect:session-expired', handleSessionExpired);
  }, []);

  const login = async (credentials) => {
    const res = await authAPI.login(credentials);
    if (res.data.token) {
      setAuthToken(res.data.token);
    }
    setSessionNotice('');
    setUser(res.data.user);
    return res.data;
  };

  const register = async (formData) => {
    const res = await authAPI.register(formData);
    if (res.data.token) {
      setAuthToken(res.data.token);
    }
    setSessionNotice('');
    setUser(res.data.user);
    return res.data;
  };

  const updateProfile = async (profileData) => {
    const res = await authAPI.updateProfile(profileData);
    setUser(res.data.user);
    return res.data;
  };

  const logout = async () => {
    try {
      await authAPI.logout();
    } finally {
      setAuthToken(null);
      setSessionNotice('');
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionNotice,
        clearSessionNotice: () => setSessionNotice(''),
        login,
        register,
        updateProfile,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
