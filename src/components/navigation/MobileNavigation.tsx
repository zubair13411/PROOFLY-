import React, { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { PRIMARY_NAV_LINKS } from '../../data/marketingData';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { fastTransition } from '../../lib/motion';

interface MobileNavigationProps {
  open: boolean;
  onClose: () => void;
}

export const MobileNavigation: React.FC<MobileNavigationProps> = ({ open, onClose }) => {
  const { pathname } = useLocation();

  useEffect(() => {
    onClose();
  }, [pathname, onClose]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          id="mobile-navigation-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          className="fixed inset-0 z-50 lg:hidden"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fastTransition}
            onClick={onClose}
            className="fixed inset-0 bg-ink/55"
            aria-hidden="true"
          />

          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={fastTransition}
            className="fixed right-0 top-0 bottom-0 z-10 flex w-full max-w-xs flex-col border-l border-neutral-border bg-ivory px-6 py-5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-neutral-border pb-4">
              <span className="font-display font-bold text-base tracking-[-0.02em] text-ink">
                PROOFLY
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close navigation menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-ink cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <nav aria-label="Mobile menu" className="mt-6 flex-1 overflow-y-auto">
              <ul className="space-y-1">
                {PRIMARY_NAV_LINKS.map((item) => (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      onClick={onClose}
                      className={`block rounded-[4px] px-3 py-2.5 text-base font-medium ${
                        pathname === item.to
                          ? 'bg-white text-ink border border-neutral-border'
                          : 'text-slate hover:bg-white/70 hover:text-ink'
                      }`}
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link
                    to="/about"
                    onClick={onClose}
                    className={`block rounded-[4px] px-3 py-2.5 text-base font-medium ${
                      pathname === '/about'
                        ? 'bg-white text-ink border border-neutral-border'
                        : 'text-slate hover:bg-white/70 hover:text-ink'
                    }`}
                  >
                    About
                  </Link>
                </li>
                <li>
                  <Link
                    to="/faq"
                    onClick={onClose}
                    className={`block rounded-[4px] px-3 py-2.5 text-base font-medium ${
                      pathname === '/faq'
                        ? 'bg-white text-ink border border-neutral-border'
                        : 'text-slate hover:bg-white/70 hover:text-ink'
                    }`}
                  >
                    FAQ
                  </Link>
                </li>
                <li>
                  <Link
                    to="/contact"
                    onClick={onClose}
                    className={`block rounded-[4px] px-3 py-2.5 text-base font-medium ${
                      pathname === '/contact'
                        ? 'bg-white text-ink border border-neutral-border'
                        : 'text-slate hover:bg-white/70 hover:text-ink'
                    }`}
                  >
                    Contact
                  </Link>
                </li>
              </ul>
            </nav>

            <div className="mt-6 flex flex-col gap-2.5 border-t border-neutral-border pt-5">
              <PrimaryButton to="/signup" className="w-full" onClick={() => onClose()}>
                Get Started
              </PrimaryButton>
              <SecondaryButton to="/demo" className="w-full" onClick={() => onClose()}>
                Open Live Demo
              </SecondaryButton>
              <SecondaryButton to="/login" className="w-full" onClick={() => onClose()}>
                Sign In
              </SecondaryButton>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
