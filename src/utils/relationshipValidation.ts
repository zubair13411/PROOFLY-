import type {
  EvidenceRelationshipRecord,
  EvidenceRelationshipType,
  RelationshipTargetType,
} from '../types/intelligence';

export const RELATIONSHIP_TYPE_LABELS: Record<EvidenceRelationshipType, string> = {
  supports: 'Supports Transaction',
  payment_for: 'Payment Proof For',
  delivery_for: 'Delivery Record For',
  invoice_for: 'Invoice For',
  communication_about: 'Communication About',
  disputes: 'Disputes',
  resolves: 'Resolves',
  references: 'References',
};

export const VALID_RELATIONSHIP_TYPES: ReadonlySet<EvidenceRelationshipType> = new Set([
  'supports',
  'payment_for',
  'delivery_for',
  'invoice_for',
  'communication_about',
  'disputes',
  'resolves',
  'references',
]);

export const VALID_RELATIONSHIP_TARGET_TYPES: ReadonlySet<RelationshipTargetType> = new Set([
  'transaction',
  'evidence',
  'complaint',
]);

export function buildRelationshipId(params: {
  sourceEvidenceId: string;
  targetType: RelationshipTargetType;
  targetId: string;
  relationshipType: EvidenceRelationshipType;
}): string {
  const s = params.sourceEvidenceId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const t = params.targetId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const r = params.relationshipType.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return `rel_${s}_${params.targetType}_${t}_${r}`.slice(0, 128);
}

export function validateRelationshipCreation(params: {
  workspaceId: string;
  sourceWorkspaceId: string;
  targetWorkspaceId: string;
  sourceEvidenceId: string;
  targetType: RelationshipTargetType;
  targetId: string;
  relationshipType: EvidenceRelationshipType;
  sourceArchived?: boolean;
  targetArchived?: boolean;
  notes?: string;
  existingRelationships?: ReadonlyArray<
    Pick<
      EvidenceRelationshipRecord,
      'sourceEvidenceId' | 'targetType' | 'targetId' | 'relationshipType' | 'relationshipStatus'
    >
  >;
}): { valid: boolean; error?: string } {
  if (!params.workspaceId || params.workspaceId.length < 4) {
    return { valid: false, error: 'Valid workspaceId is required.' };
  }
  if (
    params.sourceWorkspaceId !== params.workspaceId ||
    params.targetWorkspaceId !== params.workspaceId
  ) {
    return {
      valid: false,
      error: 'Cross-workspace references are blocked; source and target must belong to the same workspace.',
    };
  }
  if (!VALID_RELATIONSHIP_TARGET_TYPES.has(params.targetType)) {
    return { valid: false, error: 'Unsupported relationship target type.' };
  }
  if (!VALID_RELATIONSHIP_TYPES.has(params.relationshipType)) {
    return { valid: false, error: 'Unsupported relationship type.' };
  }
  if (params.targetType === 'evidence' && params.sourceEvidenceId === params.targetId) {
    return { valid: false, error: 'An evidence record cannot reference itself.' };
  }
  if (params.sourceArchived || params.targetArchived) {
    return {
      valid: false,
      error: 'Restore archived records before creating new active relationships.',
    };
  }
  if (params.notes && params.notes.trim().length > 500) {
    return { valid: false, error: 'Relationship notes must be 500 characters or fewer.' };
  }

  const duplicate = (params.existingRelationships ?? []).find(
    (rel) =>
      rel.relationshipStatus !== 'archived' &&
      rel.relationshipStatus !== 'rejected' &&
      rel.sourceEvidenceId === params.sourceEvidenceId &&
      rel.targetType === params.targetType &&
      rel.targetId === params.targetId &&
      rel.relationshipType === params.relationshipType
  );
  if (duplicate) {
    return {
      valid: false,
      error: 'An identical active or suggested relationship already exists between these records.',
    };
  }

  return { valid: true };
}
