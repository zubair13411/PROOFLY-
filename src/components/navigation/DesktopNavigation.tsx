import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import { PRIMARY_NAV_LINKS } from '../../data/marketingData';
import { Dropdown } from '../ui/Dropdown';
import { MagneticControl } from '../ui/MagneticControl';
import { fastTransition } from '../../lib/motion';

export const DesktopNavigation: React.FC = () => {
  const { pathname } = useLocation();

  return (
    <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-8">
      {PRIMARY_NAV_LINKS.map((item) => {
        const isActive =
          item.to === pathname ||
          Boolean(item.dropdown?.some((sub) => sub.to === pathname));

        if (item.dropdown) {
          return (
            <MagneticControl key={item.label} maxPullPx={4}>
              <Dropdown
                label={item.label}
                items={item.dropdown}
                isActive={isActive}
              />
            </MagneticControl>
          );
        }

        return (
          <MagneticControl key={item.to} maxPullPx={4}>
            <Link
              to={item.to}
              className={`group relative py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 ${
                isActive ? 'text-ink' : 'text-slate hover:text-ink'
              }`}
            >
              <span>{item.label}</span>
              {isActive ? (
                <motion.span
                  layoutId="proofly-desktop-nav-indicator"
                  transition={fastTransition}
                  className="absolute inset-x-0 -bottom-0.5 h-[2px] bg-gradient-to-r from-crimson to-violet"
                  aria-hidden="true"
                />
              ) : (
                <span
                  className="absolute inset-x-0 -bottom-0.5 h-[1.5px] origin-left scale-x-0 bg-gradient-to-r from-crimson to-violet transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-x-100"
                  aria-hidden="true"
                />
              )}
            </Link>
          </MagneticControl>
        );
      })}
    </nav>
  );
};
