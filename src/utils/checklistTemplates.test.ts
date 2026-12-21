import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateChecklistProgress,
  canSetChecklistItemStatus,
  getDefaultChecklistTemplate,
} from './checklistTemplates.ts';

describe('Deterministic Transaction Evidence Checklists', () => {
  it('provides category-specific default checklists', () => {
    const physical = getDefaultChecklistTemplate('physical_goods');
    const digital = getDefaultChecklistTemplate('digital_goods');
    assert.ok(physical.some((i) => i.category === 'waybill' && i.required));
    assert.equal(
      digital.some((i) => i.category === 'waybill'),
      false
    );
  });

  it('blocks completed or linked_pending_review without linked evidence IDs', () => {
    const noFiles = canSetChecklistItemStatus(
      { linkedEvidenceIds: [], required: true },
      'completed'
    );
    assert.equal(noFiles.allowed, false);

    const withFile = canSetChecklistItemStatus(
      { linkedEvidenceIds: ['ev_001'], required: true },
      'completed'
    );
    assert.equal(withFile.allowed, true);

    const naAllowed = canSetChecklistItemStatus(
      { linkedEvidenceIds: [], required: true },
      'not_applicable'
    );
    assert.equal(naAllowed.allowed, true);
  });

  it('calculates deterministic completeness percentage and avoids zero-division', () => {
    const empty = calculateChecklistProgress([]);
    assert.equal(empty.completenessPercent, null);

    const partial = calculateChecklistProgress([
      { required: true, status: 'completed' },
      { required: true, status: 'linked_pending_review' },
      { required: true, status: 'missing' },
      { required: true, status: 'not_applicable' },
      { required: false, status: 'missing' },
    ]);
    assert.equal(partial.totalRequired, 3);
    assert.equal(partial.completedRequired, 1);
    assert.equal(partial.missingRequiredCount, 2);
    assert.equal(partial.linkedPendingReviewCount, 1);
    assert.equal(partial.notApplicableCount, 1);
    assert.equal(partial.completenessPercent, 33);
  });
});
