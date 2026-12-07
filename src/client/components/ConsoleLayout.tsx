import React, { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  Ban,
  FileCode2,
  Globe,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Send,
  Shield,
  ShieldAlert,
  Webhook,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../lib/api.ts';

export function ConsoleLayout() {
  const { user, organizations, projects, activeProject, setActiveProjectId, refreshWorkspaces, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [projName, setProjName] = useState('');
  const [projOrgId, setProjOrgId] = useState('');
  const [projError, setProjError] = useState('');
  const location = useLocation();

  const isAdmin = user && (user.globalRole === 'OWNER' || user.globalRole === 'ADMIN');

  const navItems = [
    { to: '/console', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/console/compose', label: 'Compose', icon: Send },
    { to: '/console/activity', label: 'Activity Logs', icon: Activity },
    { to: '/console/sandbox', label: 'Sandbox Sink', icon: Inbox },
    { to: '/console/domains', label: 'Sender Domains', icon: Globe },
    { to: '/console/credentials', label: 'API & SMTP Keys', icon: KeyRound },
    { to: '/console/templates', label: 'Templates', icon: FileCode2 },
    { to: '/console/webhooks', label: 'Webhooks', icon: Webhook },
    { to: '/console/suppressions', label: 'Suppressions', icon: Ban },
    { to: '/console/security', label: 'Account Security', icon: Shield },
    ...(isAdmin ? [{ to: '/console/admin', label: 'Admin Console', icon: ShieldAlert }] : []),
  ];

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setProjError('');
    try {
      const targetOrg = projOrgId || organizations[0]?.id;
      if (!targetOrg) return;
      const created = await apiFetch<{ id: string }>('/api/console/projects', {
        method: 'POST',
        body: JSON.stringify({ organizationId: targetOrg, name: projName }),
      });
      await refreshWorkspaces();
      setActiveProjectId(created.id);
      setProjName('');
      setNewProjOpen(false);
    } catch (err) {
      setProjError(err instanceof ApiClientError ? err.message : 'Unable to create project.');
    }
  };

  const pageTitle = navItems.find((n) => (n.end ? location.pathname === n.to : location.pathname.startsWith(n.to)))?.label || 'Console';

  return (
    <div className="min-h-screen bg-[#080D1B] text-[#EEF2FF] flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* 260px Workspace Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-[260px] shrink-0 border-r border-[#ADBEE6]/14 bg-[#080D1B] flex flex-col justify-between transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 space-y-5 overflow-y-auto">
          <div className="flex items-center justify-between px-2">
            <Link to="/" className="text-lg font-bold tracking-tight text-white font-[var(--font-display)]">
              SaffatMail
            </Link>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1.5 text-[#9AA8C7] hover:text-white"
              aria-label="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Active Project Selector */}
          <div className="space-y-1.5 px-1">
            <div className="flex items-center justify-between text-[11px] text-[#9AA8C7]">
              <span>Active Project</span>
              <button
                type="button"
                onClick={() => {
                  setProjOrgId(organizations[0]?.id || '');
                  setNewProjOpen(true);
                }}
                className="inline-flex items-center gap-1 text-[#47D7CE] hover:text-white"
              >
                <Plus className="w-3 h-3" /> New
              </button>
            </div>
            <select
              value={activeProject?.id || ''}
              onChange={(e) => setActiveProjectId(e.target.value)}
              aria-label="Select active project"
              className="w-full px-3 py-2 rounded-lg bg-[#10182B] border border-[#ADBEE6]/18 text-xs font-medium text-white focus:outline-none focus:border-[#8B70FF]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.organization_name} / {p.name}
                </option>
              ))}
            </select>
          </div>

          <nav className="space-y-0.5" aria-label="Console">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setSidebarOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors duration-150 whitespace-nowrap ${
                      isActive
                        ? 'bg-[#8B70FF]/18 text-white border border-[#8B70FF]/40'
                        : 'text-[#9AA8C7] hover:text-white hover:bg-[#10182B] border border-transparent'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-[#ADBEE6]/12 space-y-3">
          <div className="px-1">
            <div className="text-xs font-medium text-white truncate">{user?.name}</div>
            <div className="text-[11px] text-[#9AA8C7] truncate">
              {user?.email} · {user?.globalRole}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-[#ADBEE6]/16 text-xs font-medium text-[#9AA8C7] hover:text-white hover:border-[#ADBEE6]/40 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 px-6 border-b border-[#ADBEE6]/14 bg-[#080D1B]/90 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-[#ADBEE6]/18 text-[#9AA8C7] hover:text-white"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-xs text-[#9AA8C7] truncate">
              <span>{activeProject?.organization_name || 'Workspace'}</span>
              <span className="mx-1.5">/</span>
              <span>{activeProject?.name || 'Project'}</span>
              <span className="mx-1.5">/</span>
              <span className="text-white font-medium">{pageTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              to="/docs"
              className="text-xs font-medium text-[#9AA8C7] hover:text-white transition-colors whitespace-nowrap"
            >
              API Docs
            </Link>
            <Link
              to="/console/compose"
              className="px-3.5 py-1.5 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              Send Email
            </Link>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1160px] w-full mx-auto">
          <Outlet />
        </main>
      </div>

      {/* Create Project Modal */}
      {newProjOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#ADBEE6]/20 bg-[#10182B] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Create Project</h2>
              <button type="button" onClick={() => setNewProjOpen(false)} className="text-[#9AA8C7] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            {projError && <p className="text-xs text-rose-300">{projError}</p>}
            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Workspace</label>
                <select
                  value={projOrgId || organizations[0]?.id || ''}
                  onChange={(e) => setProjOrgId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-xs text-white"
                >
                  {organizations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA8C7] mb-1.5">Project Name</label>
                <input
                  type="text"
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="Production Transactional"
                  className="w-full px-3 py-2 rounded-lg bg-[#080D1B] border border-[#ADBEE6]/20 text-sm text-white focus:outline-none focus:border-[#8B70FF]"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewProjOpen(false)}
                  className="px-4 py-2 rounded-lg border border-[#ADBEE6]/20 text-xs text-[#9AA8C7] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#8B70FF] hover:bg-[#7B5EFF] text-xs font-semibold text-white"
                >
                  Create Project
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
