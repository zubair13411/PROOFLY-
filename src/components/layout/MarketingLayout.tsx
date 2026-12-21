import React, { useEffect, useRef } from 'react';
import { StickyHeader } from '../navigation/StickyHeader';
import { FooterNavigation } from '../navigation/FooterNavigation';

interface MarketingLayoutProps {
  children: React.ReactNode;
}

export const MarketingLayout: React.FC<MarketingLayoutProps> = ({ children }) => {
  const progressRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let rafId = 0;

    const updateProgress = () => {
      rafId = 0;
      const el = progressRef.current;
      if (!el) return;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      el.style.transform = `scaleX(${ratio})`;
    };

    const handleScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateProgress);
      }
    };

    updateProgress();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-ivory text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-70 focus:rounded-[4px] focus:bg-ink focus:px-4 focus:py-2 focus:text-xs focus:font-medium focus:text-ivory"
      >
        Skip to main content
      </a>

      <div
        ref={progressRef}
        aria-hidden="true"
        style={{ transform: 'scaleX(0)' }}
        className="fixed top-0 left-0 right-0 z-40 h-[2px] origin-left bg-brass pointer-events-none will-change-transform"
      />

      <StickyHeader />

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <FooterNavigation />
    </div>
  );
};
