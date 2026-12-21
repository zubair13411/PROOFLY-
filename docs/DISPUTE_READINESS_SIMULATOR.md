# Rule-Based Dispute Readiness Simulator (Feature B)

## 1. Purpose & Scope
The **Rule-Based Dispute Readiness Simulator** helps workspace operators evaluate documentation completeness, evidence integrity, checklist readiness, matching conflicts, and complaint workflow coverage for a transaction, a complaint (linked or unlinked), or both combined—and preview interactive, read-only "what-if" remediation scenarios before or during a commercial dispute.

All assessments and scenario simulations are **100% deterministic, rule-based, and zero-paid-API** (no Gemini or external AI calls, no legal-outcome prediction, and zero Firestore writes).

## 2. Reused Deterministic Engines
Rather than duplicating rules, `src/services/intelligence/disputeReadinessSimulator.ts` directly calls and correlates:
1. `evaluateTransactionMissingEvidence()` & `classifyMissingEvidenceSeverity()` (`src/utils/missingEvidenceIntelligence.ts`)
2. `evaluateComplaintIntelligence()` & `isComplaintUnresolved()` (`src/utils/complaintIntelligence.ts`)
3. `calculateChecklistProgress()` & `canSetChecklistItemStatus()` (`src/utils/checklistTemplates.ts`)
4. Existing `EvidenceMatchResult` conflict records (`src/services/intelligence/matchingService.ts`)
5. Existing `EvidenceRecord.integrityStatus` & `reviewStatus` metadata (`src/types/evidence.ts`)

## 3. Ruleset Version & Rule Catalog (`v1.0.0`)
`DISPUTE_READINESS_RULESET_VERSION = '1.0.0'`

| Rule ID | Source | Summary |
| :--- | :--- | :--- |
| `DR-CHK-UNINIT` | Missing Evidence Engine | Active non-draft, non-cancelled transaction has no initialized checklist. |
| `DR-CHK-NOPROOF` | Missing Evidence Engine | Checklist item marked `completed` with zero linked evidence files. |
| `DR-CHK-ARCHIVED` | Missing Evidence Engine | Checklist item references a soft-archived Evidence Vault record. |
| `DR-CHK-UNREL` | Missing Evidence Engine | Checklist item references an evidence file not linked to the transaction. |
| `DR-CHK-AWAIT` | Missing Evidence Engine | Matching unlinked or transaction-level file exists but is not attached to checklist. |
| `DR-CHK-REQ` | Missing Evidence Engine | Required (or optional) checklist item is `missing` without candidate proof. |
| `DR-CHK-PENDREV` | Missing Evidence Engine | Checklist item is `linked_pending_review` awaiting human completion. |
| `DR-PAY-001` | Status vs. Proof Rules | `paymentStatus` is `paid` or `partially_paid` without active non-rejected payment proof or receipt. |
| `DR-REFUND-001` | Status vs. Proof Rules | `paymentStatus` is `refunded` without active refund/payment receipt proof. |
| `DR-DLV-001` | Status vs. Proof Rules | `deliveryStatus` is `delivered` without active delivery confirmation (POD). |
| `DR-DLV-002` | Status vs. Proof Rules | `deliveryStatus` is `shipped` without active waybill or delivery proof. |
| `DR-REF-TRACK` | Status vs. Proof Rules | Shipped/delivered physical goods transaction lacks a `courierTrackingNumber`. |
| `DR-INT-001` | Integrity Ledger | Active linked file has `integrityStatus === 'hash_mismatch'` (byte change alert, never proof of fraud). |
| `DR-INT-UNAVAIL` | Integrity Ledger | Active linked file has `pending`, `unavailable`, or missing SHA-256 digest. |
| `DR-REV-REJECTED` | Integrity Ledger | Active linked file has `reviewStatus === 'rejected'`. |
| `DR-REV-PENDING` | Integrity Ledger | Active linked file is still in `pending_review` status. |
| `DR-CONF-CURR` / `DR-CONF-ID` | Status vs. Proof Rules | Evidence metadata (`currency`, `invoiceNumber`, `courierTrackingNumber`, `amountMinor`) conflicts with transaction fields. |
| `DR-MATCH-CONFLICT` | Matching Engine | Active `conflict` matching suggestion exists for the transaction. |
| `DR-CMP-UNLINKED` | Complaint Intelligence | Complaint has no linked workspace transaction. |
| `DR-CMP-NOPROOF` | Complaint Intelligence | Complaint has zero directly attached supporting evidence files. |
| `DR-CMP-PAY` / `DR-CMP-DLV` | Complaint Intelligence | Payment or delivery complaint lacks corresponding proof across complaint and transaction evidence. |
| `DR-CMP-ARCHIVED` | Complaint Intelligence | Complaint links directly to a soft-archived evidence file. |
| `DR-CMP-OPEN` | Complaint Intelligence | Associated complaint remains in an unresolved lifecycle state. |
| `DR-DATA-PARTIAL` | Data Completeness | Underlying module read failed, hit pagination bounds, or lacked permission; assessment cannot claim clean readiness. |

Overlapping `unresolved_checklist_requirements` and `conflicting_associated_records` complaint indicators are automatically correlated and deduplicated when the linked transaction is evaluated alongside the complaint.

## 4. Completeness Calculation & Status Semantics
- **Checklist Completeness:** Computed via `calculateChecklistProgress()` over **required checklist items only** (excluding optional items and `not_applicable` items from the denominator). When zero required items exist, completeness reports `N/A`.
- **No False Clean Statuses:** If any Firestore query fails, pagination returns `isPartial: true`, or a dependent module read permission is missing, the simulator forces `status: 'incomplete_assessment'` and emits `DR-DATA-PARTIAL`. It never reports `documentation_complete` ("No Configured Gaps Found") under partial reads.
- **Status ≠ Proof:** Ledger statuses (`paid`, `delivered`, `refunded`) never replace actual attached evidence files.

## 5. Non-Destructive What-If Scenario Simulator
`simulateDisputeReadinessScenario()` allows operators to preview:
1. **Hypothetically Linking Existing Unlinked Workspace Evidence:** Clones existing unlinked records into a temporary in-memory assessment and reflects category coverage and `linked_pending_review` checklist transitions while preserving any integrity or identifier conflicts.
2. **Planning Hypothetical Future Evidence:** Previews which missing-category findings would be addressed *if* future files are uploaded and verified. Planned items are strictly labeled `Unuploaded / Unverified`, never increment verified file counts or checklist completion percentages, and cannot dismiss SHA-256 mismatches or conflicts.
3. **Previewing Checklist Review Changes:** Enforces `canSetChecklistItemStatus()` so items with zero linked evidence (actual or hypothetically linked existing files) cannot be simulated as `completed`.
4. **Conflict Inspection Notes:** Allows operators to flag conflicts for follow-up planning without hiding or resolving active conflicts.

All scenarios enforce `isPersisted: false`, perform deep copies so baseline state is never mutated, and automatically invalidate whenever the active workspace, transaction, or complaint target changes.

## 6. Security, RBAC, Privacy & Honest Boundaries
- **RBAC:** Loading workspace simulator data requires active workspace + member status and `intelligence:read` permission (which `viewer` and all higher workspace roles hold). Sub-modules check `transactions:read`, `evidence:read`, and `complaints:read`, gracefully surfacing `incomplete_assessment` if restricted.
- **Tenant Isolation:** Every input record is checked against `workspaceId`; cross-workspace records are rejected and counted in `crossWorkspaceRejectedCount`.
- **No Auto-Mutations:** The simulator never links evidence, completes checklist items, resolves complaints, or alters transaction statuses.
- **No Legal Claims:** Readiness assessments and checklist percentages are operational workflow metrics only—never legal advice, admissibility determinations, or dispute win probabilities.
