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
    <footer className="relative border-t border-white/12 bg-ink text-ivory">
      <div
        className="h-[2px] w-full bg-gradient-to-r from-crimson via-violet to-transparent opacity-80"
        aria-hidden="true"
      />
      <Container className="py-16 md:py-20">
        <div className="grid gap-12 md:grid-cols-12">
          <div className="md:col-span-5">
            <Link to="/" className="inline-flex items-center gap-2.5 text-ivory group">
              <BrandMark className="h-6 w-6" inverted />
              <span className="font-display text-base font-bold tracking-[-0.02em] transition-colors group-hover:text-crimson-soft">PROOFLY</span>
            </Link>
            <p className="mt-5 max-w-sm text-sm leading-relaxed text-ivory/75">
              Every Transaction. Every Proof. One Trusted Record.
            </p>
            <p className="mt-3 text-xs text-ivory/65">
              <a
                href={`mailto:${PLACEHOLDER_CONTACT.email}`}
                className="kinetic-link hover:text-ivory transition-colors"
              >
                {PLACEHOLDER_CONTACT.email}
              </a>
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            <div>
              <h2 className="text-xs font-medium text-crimson-soft/85">
                Platform
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm text-ivory/80">
                <li>
                  <Link to="/product" className="kinetic-link hover:text-ivory transition-colors">
                    Product
                  </Link>
                </li>
                <li>
                  <Link to="/solutions" className="kinetic-link hover:text-ivory transition-colors">
                    Solutions
                  </Link>
                </li>
                <li>
                  <Link to="/how-it-works" className="kinetic-link hover:text-ivory transition-colors">
                    How It Works
                  </Link>
                </li>
                <li>
                  <Link to="/security" className="kinetic-link hover:text-ivory transition-colors">
                    Security
                  </Link>
                </li>
                <li>
                  <Link to="/faq" className="kinetic-link hover:text-ivory transition-colors">
                    FAQ
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-xs font-medium text-ivory/55">
                Company
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm text-ivory/80">
                <li>
                  <Link to="/about" className="kinetic-link hover:text-ivory transition-colors">
                    About
                  </Link>
                </li>
                <li>
                  <Link to="/contact" className="kinetic-link hover:text-ivory transition-colors">
                    Contact
                  </Link>
                </li>
                <li>
                  <Link to="/login" className="kinetic-link hover:text-ivory transition-colors">
                    Sign In
                  </Link>
                </li>
                <li>
                  <Link to="/signup" className="kinetic-link hover:text-ivory transition-colors">
                    Create Workspace
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-xs font-medium text-ivory/55">
                Legal
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm text-ivory/80">
                <li>
                  <Link to="/privacy-policy" className="kinetic-link hover:text-ivory transition-colors">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className="kinetic-link hover:text-ivory transition-colors">
                    Terms of Service
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={openPreferences}
                    className="kinetic-link text-left hover:text-ivory transition-colors cursor-pointer"
                  >
                    Privacy &amp; Cookie Settings
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-14 flex flex-col gap-3 border-t border-white/12 pt-6 text-xs text-ivory/55 sm:flex-row sm:items-center sm:justify-between">
          <p>© {year} PROOFLY. All rights reserved.</p>
          <p>Demonstration previews on public pages use fictional transaction samples.</p>
        </div>
      </Container>
    </footer>
  );
};
