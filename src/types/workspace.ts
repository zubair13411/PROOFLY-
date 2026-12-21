import type { WorkspaceRole } from './auth';

export type BusinessType =
  | 'ecommerce'
  | 'clothing_brand'
  | 'electronics_retail'
  | 'distributor'
  | 'freelancer'
  | 'agency'
  | 'other';

export type TransactionCategory =
  | 'physical_goods'
  | 'digital_goods'
  | 'service'
  | 'wholesale'
  | 'other';

export type WorkspaceStatus = 'active' | 'suspended';

export type WorkspaceMemberStatus = 'active' | 'invited' | 'suspended' | 'removed';

export type WorkspaceResolutionState =
  | 'idle'
  | 'workspace_loading'
  | 'no_workspace'
  | 'onboarding_incomplete'
  | 'suspended_account'
  | 'suspended_workspace'
  | 'permission_denied'
  | 'workspace_ready'
  | 'recoverable_error';

export interface WorkspaceRecord {
  id: string;
  name: string;
  slug: string;
  businessType: BusinessType;
  industry?: string;
  country: string;
  currency: string;
  timezone: string;
  referencePrefix: string;
  defaultTransactionCategory: TransactionCategory;
  aiHumanReviewRequired: boolean;
  aiAutoSuggestEnabled: boolean;
  onboardingCompleted: boolean;
  status: WorkspaceStatus;
  ownerUid: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMemberRecord {
  uid: string;
  workspaceId: string;
  email: string;
  displayName: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
  invitedBy?: string;
  invitationId?: string;
  photoUrl?: string;
  lastActiveAt?: string | null;
  joinedAt: string;
  updatedAt: string;
}

export interface UserMembershipRecord {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
  joinedAt: string;
  updatedAt: string;
}

export interface CreateWorkspaceInput {
  name: string;
  businessType: BusinessType;
  industry?: string;
  country: string;
  currency: string;
  timezone: string;
  referencePrefix: string;
  defaultTransactionCategory: TransactionCategory;
  aiAutoSuggestEnabled: boolean;
  displayName?: string;
  jobTitle?: string;
}

export interface UpdateWorkspaceInput {
  name?: string;
  businessType?: BusinessType;
  industry?: string;
  country?: string;
  currency?: string;
  timezone?: string;
  referencePrefix?: string;
  defaultTransactionCategory?: TransactionCategory;
  aiAutoSuggestEnabled?: boolean;
  onboardingCompleted?: boolean;
}

export interface OnboardingDraft {
  step: number;
  displayName: string;
  jobTitle: string;
  workspaceName: string;
  businessType: BusinessType;
  industry: string;
  country: string;
  currency: string;
  timezone: string;
  referencePrefix: string;
  defaultTransactionCategory: TransactionCategory;
  aiAutoSuggestEnabled: boolean;
}
