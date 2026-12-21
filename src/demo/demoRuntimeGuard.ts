export const DEMO_WORKSPACE_ID = 'VITTORE-DEMO' as const;
export const DEMO_WORKSPACE_SLUG = 'vittore-demo' as const;
export const DEMO_STORAGE_KEY = 'proofly:demo:vittore:v1' as const;
export const DEMO_SESSION_FLAG_KEY = 'proofly:demo:active:v1' as const;

export function isDemoWorkspace(workspaceId?: string | null): boolean {
  return workspaceId === DEMO_WORKSPACE_ID;
}

export interface DemoSessionBridge {
  isActive: boolean;
  activeRole: import('../types/auth').WorkspaceRole;
}

let bridgeState: DemoSessionBridge = {
  isActive: false,
  activeRole: 'owner',
};

export function setDemoBridgeState(next: Partial<DemoSessionBridge>): void {
  bridgeState = { ...bridgeState, ...next };
}

export function getDemoBridgeState(): DemoSessionBridge {
  return bridgeState;
}
