export type EvidenceRecordKind =
  | 'transaction'
  | 'invoice'
  | 'payment'
  | 'courier'
  | 'communication';

export interface DemoEvidenceNode {
  id: string;
  kind: EvidenceRecordKind;
  label: string;
  reference: string;
  timestamp: string;
  source: string;
  summary: string;
  linkedFields: { key: string; value: string }[];
  integrityNote: string;
}

export interface ScatteredRecordItem {
  id: string;
  title: string;
  channel: string;
  fragmentExample: string;
  transactionTag: string;
  missingContext: string;
}

export interface WorkflowStep {
  number: string;
  title: string;
  summary: string;
  detail: string;
  artifactLabel: string;
  outcomeNote: string;
}

export interface AiPreviewScenario {
  id: 'extraction' | 'matching' | 'complaint' | 'missing';
  title: string;
  shortLabel: string;
  summary: string;
  inputTitle: string;
  inputExcerpt: string;
  suggestedFields: { field: string; value: string; reviewState: string }[];
  humanReviewNote: string;
}

export interface UseCaseProfile {
  id: string;
  sector: string;
  headline: string;
  problem: string;
  evidenceTypes: string[];
  howProoflyHelps: string;
  scenarioTitle: string;
  scenarioBody: string;
}

export interface DemoDashboardTransaction {
  id: string;
  reference: string;
  customer: string;
  amount: string;
  status: 'Active' | 'Disputed' | 'Needs Evidence' | 'Ready';
  completeness: number;
  missingItems: string[];
  updatedAt: string;
}

export interface NavDropdownItem {
  label: string;
  description: string;
  to: string;
}

export interface NavLinkConfig {
  label: string;
  to: string;
  dropdown?: NavDropdownItem[];
}
