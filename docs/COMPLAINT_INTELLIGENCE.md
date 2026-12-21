# Complaint Intelligence Foundation

## Data Model & Transaction Linkage
Complaints live in `workspaces/{workspaceId}/complaints/{complaintId}` and support both:
- **Linked complaints** (`transactionId` points to an active workspace transaction)
- **Unlinked complaints** (`transactionId: null`, explicitly labeled unlinked in the UI until an operator attaches a transaction)

## Lifecycle Statuses & Atomic Transaction Counter Sync
Valid statuses: `open`, `under_review`, `awaiting_customer`, `awaiting_business`, `resolved`, `closed`.
- Moving a complaint to `resolved` or `closed` requires a `resolutionSummary` of at least 5 characters.
- Creating, updating, or relinking a complaint atomically adjusts the linked transaction's `unresolvedComplaintCount` by a single step (`+1` or `-1`, guarded against negatives in `firestore.rules`).

## Deterministic Complaint Workflow Indicators
`evaluateComplaintIntelligence` checks up to 6 documentation readiness conditions:
1. `unlinked_transaction`
2. `no_supporting_evidence`
3. `payment_complaint_missing_payment_proof`
4. `delivery_complaint_missing_delivery_proof`
5. `unresolved_checklist_requirements`
6. `conflicting_associated_records`

These indicators describe workflow and documentation completeness strictly—they never assert legal fault, contractual liability, or dispute resolution outcomes.
