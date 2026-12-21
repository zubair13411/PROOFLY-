import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { WorkspaceRole } from '../types/auth';
import {
  DEMO_SESSION_FLAG_KEY,
  setDemoBridgeState,
} from './demoRuntimeGuard';
import { demoRepository } from './DemoRepository';

export const DEMO_PREVIEW_ROLES: Array<{
  role: WorkspaceRole;
  label: string;
  actorName: string;
}> = [
  { role: 'owner', label: 'Owner (Zubair)', actorName: 'Zubair (Founder & Owner)' },
  { role: 'admin', label: 'Admin (Zubair Admin)', actorName: 'Zubair (Admin Preview)' },
  { role: 'manager', label: 'Manager (Ayesha Karim)', actorName: 'Ayesha Karim' },
  { role: 'member', label: 'Member (Tariq Hasan)', actorName: 'Tariq Hasan' },
  { role: 'viewer', label: 'Viewer (Imran Sayeed)', actorName: 'Imran Sayeed' },
];

interface StoredDemoFlag {
  active: boolean;
  role: WorkspaceRole;
}

function readStoredDemoFlag(): StoredDemoFlag {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return { active: false, role: 'owner' };
    }
    const raw = window.sessionStorage.getItem(DEMO_SESSION_FLAG_KEY);
    if (!raw) return { active: false, role: 'owner' };
    const parsed = JSON.parse(raw) as Partial<StoredDemoFlag>;
    return {
      active: Boolean(parsed.active),
      role: parsed.role || 'owner',
    };
  } catch {
    return { active: false, role: 'owner' };
  }
}

function writeStoredDemoFlag(next: StoredDemoFlag): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (next.active) {
        window.sessionStorage.setItem(DEMO_SESSION_FLAG_KEY, JSON.stringify(next));
      } else {
        window.sessionStorage.removeItem(DEMO_SESSION_FLAG_KEY);
      }
    }
  } catch {
    // ignore
  }
}

interface DemoModeContextValue {
  isDemoMode: boolean;
  activeRole: WorkspaceRole;
  sessionRevision: number;
  enterDemo: (role?: WorkspaceRole) => void;
  exitDemo: () => void;
  resetDemo: () => void;
  switchDemoRole: (role: WorkspaceRole) => void;
}

const DemoModeContext = createContext<DemoModeContextValue | null>(null);

export const DemoModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initial = useMemo(() => {
    const stored = readStoredDemoFlag();
    const isDemoPath =
      typeof window !== 'undefined' &&
      (window.location.pathname === '/demo' || window.location.pathname.startsWith('/demo/'));
    const active = stored.active || isDemoPath;
    setDemoBridgeState({ isActive: active, activeRole: stored.role });
    if (active && !stored.active) {
      writeStoredDemoFlag({ active: true, role: stored.role });
    }
    return { active, role: stored.role };
  }, []);

  const [isDemoMode, setIsDemoMode] = useState<boolean>(initial.active);
  const [activeRole, setActiveRole] = useState<WorkspaceRole>(initial.role);
  const [sessionRevision, setSessionRevision] = useState<number>(0);

  useEffect(() => {
    setDemoBridgeState({ isActive: isDemoMode, activeRole });
  }, [isDemoMode, activeRole]);

  useEffect(() => {
    return demoRepository.subscribe(() => {
      setSessionRevision((prev) => prev + 1);
    });
  }, []);

  const enterDemo = useCallback(
    (role?: WorkspaceRole) => {
      const targetRole = role ?? activeRole ?? 'owner';
      setDemoBridgeState({ isActive: true, activeRole: targetRole });
      writeStoredDemoFlag({ active: true, role: targetRole });
      setActiveRole(targetRole);
      setIsDemoMode(true);
    },
    [activeRole]
  );

  const exitDemo = useCallback(() => {
    setDemoBridgeState({ isActive: false, activeRole: 'owner' });
    writeStoredDemoFlag({ active: false, role: 'owner' });
    setIsDemoMode(false);
    setActiveRole('owner');
  }, []);

  const resetDemo = useCallback(() => {
    demoRepository.resetSession();
    setDemoBridgeState({ isActive: true, activeRole: 'owner' });
    writeStoredDemoFlag({ active: true, role: 'owner' });
    setActiveRole('owner');
    setSessionRevision((prev) => prev + 1);
  }, []);

  const switchDemoRole = useCallback((role: WorkspaceRole) => {
    setDemoBridgeState({ isActive: true, activeRole: role });
    writeStoredDemoFlag({ active: true, role });
    setActiveRole(role);
  }, []);

  const value = useMemo<DemoModeContextValue>(
    () => ({
      isDemoMode,
      activeRole,
      sessionRevision,
      enterDemo,
      exitDemo,
      resetDemo,
      switchDemoRole,
    }),
    [isDemoMode, activeRole, sessionRevision, enterDemo, exitDemo, resetDemo, switchDemoRole]
  );

  return <DemoModeContext.Provider value={value}>{children}</DemoModeContext.Provider>;
};

export function useDemoMode(): DemoModeContextValue {
  const ctx = useContext(DemoModeContext);
  if (!ctx) {
    throw new Error('useDemoMode must be used within a DemoModeProvider');
  }
  return ctx;
}
