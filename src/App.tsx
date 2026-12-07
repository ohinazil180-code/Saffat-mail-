import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ConsoleLayout } from './client/components/ConsoleLayout.tsx';
import { AuthProvider, useAuth } from './client/context/AuthContext.tsx';
import { AuthPage } from './client/pages/AuthPage.tsx';
import { DocsPage, HomePage, StatusPage } from './client/pages/PublicSite.tsx';
import { ActivityPage, SandboxSinkPage } from './client/pages/console/ActivityAndSandbox.tsx';
import { CredentialsPage, DomainsPage } from './client/pages/console/DomainsAndCredentials.tsx';
import { ComposePage, OverviewPage } from './client/pages/console/OverviewAndCompose.tsx';
import { AdminConsolePage, SecurityPage } from './client/pages/console/SecurityAndAdmin.tsx';
import { SuppressionsPage, TemplatesPage, WebhooksPage } from './client/pages/console/TemplatesWebhooksSuppressions.tsx';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#080D1B] flex items-center justify-center text-sm text-[#9AA8C7]">
        Restoring secure session...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/status" element={<StatusPage />} />
          <Route path="/auth" element={<AuthPage />} />

          <Route
            path="/console"
            element={
              <RequireAuth>
                <ConsoleLayout />
              </RequireAuth>
            }
          >
            <Route index element={<OverviewPage />} />
            <Route path="compose" element={<ComposePage />} />
            <Route path="activity" element={<ActivityPage />} />
            <Route path="sandbox" element={<SandboxSinkPage />} />
            <Route path="domains" element={<DomainsPage />} />
            <Route path="credentials" element={<CredentialsPage />} />
            <Route path="templates" element={<TemplatesPage />} />
            <Route path="webhooks" element={<WebhooksPage />} />
            <Route path="suppressions" element={<SuppressionsPage />} />
            <Route path="security" element={<SecurityPage />} />
            <Route path="admin" element={<AdminConsolePage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
