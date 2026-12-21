# Missing Evidence Intelligence Engine

## Purpose
Evaluates each active workspace transaction, its category-tailored checklist items, linked Evidence Vault files, unlinked vault files, and active conflict match candidates to surface deterministic documentation gaps.

## Detected Finding Types
1. `missing_required`: Required (or optional) checklist item in `missing` status with no matching unlinked/linked candidate file available.
2. `completed_without_evidence`: Integrity warning when a checklist item is marked `completed` while `linkedEvidenceIds` is empty.
3. `evidence_awaiting_linkage`: Evidence file matching the missing checklist item's category already exists on the transaction or unlinked in the workspace vault.
4. `archived_linked_evidence`: A checklist item references an Evidence Vault document whose `isArchived` flag is `true`.
5. `unrelated_transaction_link`: A checklist item references an evidence ID that is no longer linked to that transaction.
6. `conflicting_records`: Triggered by `integrityStatus === 'hash_mismatch'`, `referenceIdentifiers.currency !== transaction.currency`, or an active `conflict` matching suggestion.
7. `incomplete_documentation`: Active non-draft, non-cancelled transaction with uninitialized checklists, or checklist items in `linked_pending_review`.
8. `recently_resolved`: Completed checklist items with valid linked evidence and a recorded `completedAt` timestamp.

## Deterministic Severity Rules
- `critical`: Conflicting records (SHA-256 mismatch, currency/identifier conflict), or missing required proof on a `disputed` transaction.
- `high`: Completed without evidence, unrelated transaction link, archived required evidence, or missing required `payment_proof`, `delivery_confirmation`, or `waybill`.
- `medium`: Evidence awaiting linkage for a required item, or missing required items on active non-draft transactions.
- `low`: Draft transactions, optional missing items, or resolved items.
