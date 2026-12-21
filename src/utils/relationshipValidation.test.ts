import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildRelationshipId, validateRelationshipCreation } from './relationshipValidation.ts';

describe('Evidence Relationship Engine Validation', () => {
  it('accepts valid same-workspace relationship and builds deterministic ID', () => {
    const check = validateRelationshipCreation({
      workspaceId: 'ws_alpha',
      sourceWorkspaceId: 'ws_alpha',
      targetWorkspaceId: 'ws_alpha',
      sourceEvidenceId: 'ev_100',
      targetType: 'transaction',
      targetId: 'tx_200',
      relationshipType: 'payment_for',
      notes: 'Matched bank transfer reference',
    });
    assert.equal(check.valid, true);
    const idA = buildRelationshipId({
      sourceEvidenceId: 'ev_100',
      targetType: 'transaction',
      targetId: 'tx_200',
      relationshipType: 'payment_for',
    });
    const idB = buildRelationshipId({
      sourceEvidenceId: 'ev_100',
      targetType: 'transaction',
      targetId: 'tx_200',
      relationshipType: 'payment_for',
    });
    assert.equal(idA, idB);
  });

  it('blocks self-referential evidence relationships', () => {
    const check = validateRelationshipCreation({
      workspaceId: 'ws_alpha',
      sourceWorkspaceId: 'ws_alpha',
      targetWorkspaceId: 'ws_alpha',
      sourceEvidenceId: 'ev_100',
      targetType: 'evidence',
      targetId: 'ev_100',
      relationshipType: 'references',
    });
    assert.equal(check.valid, false);
    assert.match(check.error ?? '', /cannot reference itself/i);
  });

  it('blocks cross-workspace relationship creation', () => {
    const check = validateRelationshipCreation({
      workspaceId: 'ws_alpha',
      sourceWorkspaceId: 'ws_alpha',
      targetWorkspaceId: 'ws_beta',
      sourceEvidenceId: 'ev_100',
      targetType: 'transaction',
      targetId: 'tx_999',
      relationshipType: 'supports',
    });
    assert.equal(check.valid, false);
    assert.match(check.error ?? '', /Cross-workspace/i);
  });

  it('blocks archived records and duplicate active relationships', () => {
    const archivedCheck = validateRelationshipCreation({
      workspaceId: 'ws_alpha',
      sourceWorkspaceId: 'ws_alpha',
      targetWorkspaceId: 'ws_alpha',
      sourceEvidenceId: 'ev_100',
      targetType: 'complaint',
      targetId: 'cmp_1',
      relationshipType: 'disputes',
      targetArchived: true,
    });
    assert.equal(archivedCheck.valid, false);

    const dupCheck = validateRelationshipCreation({
      workspaceId: 'ws_alpha',
      sourceWorkspaceId: 'ws_alpha',
      targetWorkspaceId: 'ws_alpha',
      sourceEvidenceId: 'ev_100',
      targetType: 'transaction',
      targetId: 'tx_200',
      relationshipType: 'invoice_for',
      existingRelationships: [
        {
          sourceEvidenceId: 'ev_100',
          targetType: 'transaction',
          targetId: 'tx_200',
          relationshipType: 'invoice_for',
          relationshipStatus: 'confirmed',
        },
      ],
    });
    assert.equal(dupCheck.valid, false);
    assert.match(dupCheck.error ?? '', /identical active or suggested/i);
  });
});
