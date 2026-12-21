export type IntegrityComparisonState =
  | 'MATCH'
  | 'MISMATCH'
  | 'NOT_YET_CHECKED'
  | 'UNAVAILABLE';

export interface IntegrityCheckRecord {
  id: string;
  workspaceId: string;
  evidenceId: string;
  evidenceName: string;
  category: string;
  storagePath: string;
  recordedSha256: string;
  recomputedSha256: string;
  status: IntegrityComparisonState;
  checkedBy: string;
  checkedByName: string;
  checkedAt: string;
  createdAt: string;
  notes?: string;
  priorStatus?: string;
}

export interface IntegrityLedgerItem {
  evidenceId: string;
  fileName: string;
  category: string;
  storagePath: string;
  fileSizeBytes: number;
  uploadedAt: string;
  uploadedByName: string;
  recordedSha256: string;
  hashAlgorithm: string;
  hashCalculatedAt: string | null;
  lastIntegrityCheckAt: string | null;
  currentStatus: IntegrityComparisonState;
  linkedTransactionIds: string[];
  primaryTransactionId: string | null;
  recheckHistory: IntegrityCheckRecord[];
}

export interface IntegrityFilterOptions {
  status: 'all' | IntegrityComparisonState;
  category: string;
  search: string;
}
