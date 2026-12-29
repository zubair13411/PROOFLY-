import React, { useCallback, useState } from 'react';
import { Menu } from 'lucide-react';
import { useScrolled } from '../../hooks/useScrolled';
import { Container } from '../common/Container';
import { Logo } from '../common/Logo';
import { DesktopNavigation } from './DesktopNavigation';
import { MobileNavigation } from './MobileNavigation';
import { PrimaryButton } from '../ui/Button';

let workspaceShellPrefetched = false;
function preloadWorkspaceShell() {
  if (workspaceShellPrefetched) return;
  workspaceShellPrefetched = true;
  void import('../../context/WorkspaceProviders');
  void import('../auth/RouteGuards');
}

export const StickyHeader: React.FC = () => {
  const scrolled = useScrolled(16);
  const [mobileOpen, setMobileOpen] = useState(false);

  const closeMobile = useCallback(() => setMobileOpen(false), []);

  return (
    <>
      <header
        className={`sticky top-0 z-30 h-16 transition-colors duration-150 ${
          scrolled
            ? 'bg-ivory/95 border-b border-neutral-border'
            : 'bg-ivory border-b border-transparent'
        }`}
      >
        <Container className="flex h-full items-center justify-between gap-8">
          <Logo />

          <DesktopNavigation />

          <div
            className="hidden lg:flex items-center shrink-0"
            onMouseEnter={preloadWorkspaceShell}
            onFocus={preloadWorkspaceShell}
          >
            <PrimaryButton to="/signup" size="sm">
              Get Started
            </PrimaryButton>
          </div>

          <div
            className="flex items-center gap-2 lg:hidden shrink-0"
            onTouchStart={preloadWorkspaceShell}
          >
            <PrimaryButton to="/demo" size="sm">
              Demo
            </PrimaryButton>
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              aria-controls="mobile-navigation-drawer"
              className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-ink hover:bg-ivory-elevated cursor-pointer"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </Container>
      </header>

      <MobileNavigation open={mobileOpen} onClose={closeMobile} />
    </>
  );
};
