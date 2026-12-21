# PROOFLY Transaction Evidence Checklists (Prompt 05)

## Purpose
Transaction Evidence Checklists establish deterministic proof expectations per commercial category (`physical_goods`, `digital_goods`, `service`, `wholesale`, `other`) so operators can detect missing documents before processor deadlines close.

## Collection Schema
- **Path**: `workspaces/{workspaceId}/transactions/{transactionId}/checklists/{itemId}`
- **Statuses**:
  - `missing`: Required or optional item with no evidence attached.
  - `linked_pending_review`: Evidence Vault file attached, awaiting human review/completion.
  - `completed`: Explicitly completed by an authorized operator (`owner | admin | manager | member`).
  - `not_applicable`: Explicitly waived as inapplicable to this transaction.

## Integrity Invariants (Client + `firestore.rules`)
- A checklist item **cannot** be created or marked `completed` or `linked_pending_review` unless `linkedEvidenceIds.size() > 0`.
- Unlinking the last evidence item from a `completed` or `linked_pending_review` checklist item automatically reverts its status to `missing` and clears `completedAt` / `completedBy`.
- Completeness percentage (`completenessPercent`) returns `null` when no required checklist items exist (`totalRequired === 0`), preventing fabricated `0%` or `100%` scores on uninitialized transactions.

## Default Templates (`src/utils/checklistTemplates.ts`)
- **Physical Goods**: Commercial Invoice, Payment Proof, Courier Waybill, Delivery Confirmation (POD), plus optional Pre-Shipment Photo.
- **Digital Goods**: Order Invoice, Payment Capture Proof, Access/Fulfillment Delivery Log, plus optional Customer Notice.
- **Service**: Signed Service Agreement / Scope Invoice, Payment Receipt, Service Completion Sign-Off, plus optional Client Communication Log.
- **Wholesale**: Wholesale Commercial Invoice, Wire Confirmation, Bill of Lading / Packing List, Consignee Receiving Confirmation, plus optional Signed PO.
- **Other**: Transaction Record / Invoice, Payment Proof, Fulfillment / Completion Proof.
