import React from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../common/Container';
import { BrandMark } from '../common/BrandMark';
import { useAnalyticsConsent } from '../common/AnalyticsConsent';
import { PLACEHOLDER_CONTACT } from '../../data/marketingData';

export const FooterNavigation: React.FC = () => {
  const year = new Date().getFullYear();
  const { openPreferences } = useAnalyticsConsent();

  return (
    <footer className="border-t border-neutral-border bg-ink text-ivory">
      <Container className="py-14 md:py-16">
        <div className="grid gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <Link to="/" className="inline-flex items-center gap-2.5 text-ivory">
              <BrandMark className="h-6 w-6" inverted />
              <span className="font-display text-base font-bold tracking-[-0.02em]">PROOFLY</span>
            </Link>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-ivory/80">
              Every Transaction. Every Proof. One Trusted Record.
            </p>
            <p className="mt-3 text-xs text-ivory/70">
              <a
                href={`mailto:${PLACEHOLDER_CONTACT.email}`}
                className="underline underline-offset-4 hover:text-ivory transition-colors"
              >
                {PLACEHOLDER_CONTACT.email}
              </a>
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-brass">
                Platform
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm text-ivory/80">
                <li>
                  <Link to="/product" className="hover:text-ivory transition-colors">
                    Product
                  </Link>
                </li>
                <li>
                  <Link to="/solutions" className="hover:text-ivory transition-colors">
                    Solutions
                  </Link>
                </li>
                <li>
                  <Link to="/how-it-works" className="hover:text-ivory transition-colors">
                    How It Works
                  </Link>
                </li>
                <li>
                  <Link to="/security" className="hover:text-ivory transition-colors">
                    Security
                  </Link>
                </li>
                <li>
                  <Link to="/faq" className="hover:text-ivory transition-colors">
                    FAQ
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-brass">
                Company
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm text-ivory/80">
                <li>
                  <Link to="/about" className="hover:text-ivory transition-colors">
                    About
                  </Link>
                </li>
                <li>
                  <Link to="/contact" className="hover:text-ivory transition-colors">
                    Contact
                  </Link>
                </li>
                <li>
                  <Link to="/login" className="hover:text-ivory transition-colors">
                    Sign In
                  </Link>
                </li>
                <li>
                  <Link to="/signup" className="hover:text-ivory transition-colors">
                    Create Workspace
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-brass">
                Legal
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm text-ivory/80">
                <li>
                  <Link to="/privacy-policy" className="hover:text-ivory transition-colors">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className="hover:text-ivory transition-colors">
                    Terms of Service
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={openPreferences}
                    className="text-left hover:text-ivory transition-colors cursor-pointer"
                  >
                    Privacy &amp; Cookie Settings
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-white/12 pt-6 text-xs text-ivory/60 sm:flex-row sm:items-center sm:justify-between">
          <p>© {year} PROOFLY. All rights reserved.</p>
          <p>Demonstration previews on public pages use fictional transaction samples.</p>
        </div>
      </Container>
    </footer>
  );
};
