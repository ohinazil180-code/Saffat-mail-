import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setAccessToken } from '../lib/api.ts';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  globalRole: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'USER';
  status: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED';
  emailVerifiedAt: string | null;
  mfaEnabled: boolean;
}

export interface ProjectSummary {
  id: string;
  organization_id: string;
  organization_name: string;
  name: string;
  slug: string;
  daily_quota_limit: number;
  monthly_quota_limit: number;
  suspended: boolean;
  retention_days: number;
  role: string;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  suspended: boolean;
  role: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  sessionId: string | null;
  loading: boolean;
  organizations: OrganizationSummary[];
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  setActiveProjectId: (id: string) => void;
  setAuthenticatedSession: (user: AuthUser, accessToken: string, sessionId: string) => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');

  const refreshWorkspaces = useCallback(async () => {
    const [orgs, projs] = await Promise.all([
      apiFetch<OrganizationSummary[]>('/api/console/organizations'),
      apiFetch<ProjectSummary[]>('/api/console/projects'),
    ]);
    setOrganizations(orgs);
    setProjects(projs);
    setActiveProjectId((prev) => (prev && projs.some((p) => p.id === prev) ? prev : projs[0]?.id || ''));
  }, []);

  const setAuthenticatedSession = useCallback(
    async (nextUser: AuthUser, accessToken: string, nextSessionId: string) => {
      setAccessToken(accessToken);
      setUser(nextUser);
      setSessionId(nextSessionId);
      await refreshWorkspaces();
    },
    [refreshWorkspaces]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const refreshed = await apiFetch<{
          accessToken: string;
          sessionId: string;
          user: AuthUser;
        }>('/api/auth/refresh', {
          method: 'POST',
          skipAuthRefresh: true,
        });
        if (!mounted) return;
        setAccessToken(refreshed.accessToken);
        setUser(refreshed.user);
        setSessionId(refreshed.sessionId);
        await refreshWorkspaces();
      } catch {
        if (mounted) {
          setAccessToken(null);
          setUser(null);
          setSessionId(null);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [refreshWorkspaces]);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore if session already expired
    } finally {
      setAccessToken(null);
      setUser(null);
      setSessionId(null);
      setOrganizations([]);
      setProjects([]);
      setActiveProjectId('');
    }
  }, []);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  return (
    <AuthContext.Provider
      value={{
        user,
        sessionId,
        loading,
        organizations,
        projects,
        activeProject,
        setActiveProjectId,
        setAuthenticatedSession,
        refreshWorkspaces,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
