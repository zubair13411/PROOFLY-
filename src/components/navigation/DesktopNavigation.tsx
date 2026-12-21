import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { PRIMARY_NAV_LINKS } from '../../data/marketingData';
import { Dropdown } from '../ui/Dropdown';

export const DesktopNavigation: React.FC = () => {
  const { pathname } = useLocation();

  return (
    <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-7">
      {PRIMARY_NAV_LINKS.map((item) => {
        const isActive =
          item.to === pathname ||
          Boolean(item.dropdown?.some((sub) => sub.to === pathname));

        if (item.dropdown) {
          return (
            <Dropdown
              key={item.label}
              label={item.label}
              items={item.dropdown}
              isActive={isActive}
            />
          );
        }

        return (
          <Link
            key={item.to}
            to={item.to}
            className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
              isActive
                ? 'text-ink underline underline-offset-8 decoration-brass decoration-2'
                : 'text-slate hover:text-ink'
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
};
