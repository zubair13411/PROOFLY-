# Unified Transaction Timeline Engine

## Purpose
Assembles a single chronological `TimelineEvent[]` stream per transaction from recorded transaction metadata, immutable `activityEvents`, linked `evidence`, completed `checklists`, linked `complaints`, and `evidenceRelationships`.

## Strict Timestamp Provenance
PROOFLY separates three distinct time concepts and never conflates them:
- `occurredAt` (*Occurred*): Shown **only** when explicitly present on the underlying business record (`transaction.orderDate`, `evidence.documentDate`, or `complaint.reportedAt`). An evidence upload timestamp is **never** substituted as a missing `documentDate`.
- `recordedAt` (*Recorded*): Authoritative server/system timestamp when the record or activity event was persisted in Firestore (`createdAt`, `uploadedAt`, `completedAt`, `recordedAt`).
- `modifiedAt` (*Modified*): Populated only when `updatedAt` differs from the original recorded timestamp.

## Filtering & Pagination
`filterAndPaginateTimeline` supports deterministic category filtering (`all`, `transaction`, `payment`, `delivery`, `evidence`, `checklist`, `complaint`, `activity`), ascending/descending sort direction, and bounded incremental pagination.
