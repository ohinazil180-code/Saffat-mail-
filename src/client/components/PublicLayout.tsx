import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.tsx';

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();

  const navLinkClass = (path: string) =>
    `text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 hover:text-white ${
      location.pathname === path ? 'text-white underline underline-offset-8 decoration-[#8B70FF]' : 'text-[#9AA8C7]'
    }`;

  return (
    <div className="min-h-screen bg-[#080D1B] text-[#EEF2FF] flex flex-col">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#ADBEE6]/14 bg-[#080D1B]/90 backdrop-blur-md">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 font-[var(--font-display)]"
          >
            SaffatMail
          </Link>

          <nav className="hidden md:flex items-center gap-7" aria-label="Primary">
            <a href="/#capabilities" className="text-sm font-medium text-[#9AA8C7] hover:text-white transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
            <Link to="/docs" className={navLinkClass('/docs')}>
              Docs
            </Link>
            <a href="/#quotas" className="text-sm font-medium text-[#9AA8C7] hover:text-white transition-colors whitespace-nowrap shrink-0">
              Quotas
            </a>
            <Link to="/status" className={navLinkClass('/status')}>
              Status
            </Link>
          </nav>

          <div className="flex items-center shrink-0">
            <Link
              to={user ? '/console' : '/auth'}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#8B70FF] hover:bg-[#7B5EFF] rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#47D7CE]"
            >
              {user ? 'Open Console' : 'Sign In'}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-[#ADBEE6]/14 bg-[#080D1B] mt-24">
        <div className="max-w-[1200px] mx-auto px-6 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 text-xs text-[#9AA8C7]">
          <div className="space-y-1">
            <p className="font-semibold text-[#EEF2FF]">SaffatMail</p>
            <p>Multi-tenant transactional email infrastructure · REST &amp; Authenticated SMTP</p>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Link to="/docs" className="hover:text-white transition-colors whitespace-nowrap">
              API &amp; SMTP Reference
            </Link>
            <Link to="/status" className="hover:text-white transition-colors whitespace-nowrap">
              Service Status
            </Link>
            <a href="mailto:abuse@saffatmail.example" className="hover:text-white transition-colors whitespace-nowrap">
              Report Abuse
            </a>
            <Link to="/auth" className="hover:text-white transition-colors whitespace-nowrap">
              Developer Access
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
