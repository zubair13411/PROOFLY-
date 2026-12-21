# PROOFLY Transactions & Dashboard Specification

## Firestore Data Model (`workspaces/{workspaceId}/transactions/{transactionId}`)
Every transaction is strictly scoped under its parent workspace subcollection:
- `id`: Document ID (`4–128` chars, `^[a-zA-Z0-9_-]+$`).
- `workspaceId`: Immutable parent workspace identifier.
- `transactionReference`: Human-readable reference (`3–40` chars, `^[A-Z0-9_-]+$`).
- `transactionCategory`: `physical_goods | digital_goods | service | wholesale | other`.
- `customerName` (required, `2–120` chars), `customerEmail` (optional, max `254`), `customerPhone` (optional, max `32`).
- `productOrService` (required, `2–160` chars), `description` (optional, max `1000`).
- `quantity`: Positive number (`> 0`, `<= 1,000,000`).
- `unitPriceMinor`: Integer minor units (`>= 0`, avoids JS floating-point drift).
- `totalAmountMinor`: Integer minor units (`Math.round(quantity * unitPriceMinor)`).
- `currency`: 3-letter ISO 4217 uppercase currency code (`USD`, `EUR`, `GBP`, `CAD`, `AUD`, `SGD`, `BDT`, `INR`, `AED`, `JPY`).
- `orderDate`: ISO date string `YYYY-MM-DD`.
- `paymentMethod`: Optional payment method label (max `60` chars).
- `paymentStatus`: `unpaid | pending | partially_paid | paid | refunded | partially_refunded | failed`.
- `deliveryStatus`: `not_applicable | pending | processing | shipped | delivered | failed | returned`.
- `transactionStatus`: `draft | open | completed | disputed | cancelled`.
- `notes`: Optional internal notes (max `2000` chars).
- `isArchived`: Boolean (`false` for active records, `true` for soft-archived records).
- `archivedAt`: Server timestamp when archived, `null` when active.
- `archivedBy`: Actor UID when archived, `null` when active.
- `evidenceCount` / `unresolvedComplaintCount`: Reserved integer counters locked to `0` in Prompt 04 until Prompts 05 & 07.
- `createdBy`, `updatedBy`, `createdAt`, `updatedAt`: Server-timestamped audit metadata.

## Independent Status Lifecycles & Transitions
Payment, delivery, and transaction lifecycle states are strictly decoupled. Marking `paymentStatus = 'paid'` or `deliveryStatus = 'delivered'` **never** auto-completes `transactionStatus`.
- **Payment Transitions**: `refunded` is terminal.
- **Delivery Transitions**: `delivered -> delivered | returned`.
- **Transaction Lifecycle Transitions**: `completed -> completed | disputed | open`; `cancelled` is terminal.
- **Consistency Guards**: Completing a transaction (`transactionStatus = 'completed'`) is blocked when `paymentStatus = 'failed'` or `deliveryStatus = 'failed'`.

## Query Strategy, Bounds & Composite Indexes
- **Dashboard Metrics**: Uses Firestore `getCountFromServer()` aggregations (`total`, `completed`, `open + draft`, `disputed`, `archived`) plus bounded `limit(6)` recent transactions and `limit(8)` recent `activityEvents`. Zero full-collection reads.
- **Cursor Pagination**: `TransactionsPage` uses `orderBy(sortField, sortDirection)` + `startAfter(cursor)` + `limit(pageSize + 1)` with a cursor stack for `Previous` / `Next` navigation.
- **Composite Indexes (`firestore.indexes.json`)**: Required for combining `isArchived` equality with `transactionStatus`, `paymentStatus`, `deliveryStatus`, `orderDate`, `createdAt`, `totalAmountMinor`, or `customerName`. Deploy indexes via Firebase CLI (`firebase deploy --only firestore:indexes`) or follow the Firebase Console link returned in Firestore errors if an index is missing.

## Soft Archive & Restore Rules
- Permanent deletes (`allow delete: if false`) are disabled on transactions.
- Only `owner`, `admin`, and `manager` roles may soft-archive or restore a record.
- Archived records cannot be edited unless explicitly restored first.
- Every create, edit, status change, archive, and restore logs an immutable entry to `workspaces/{workspaceId}/activityEvents/{eventId}` for Prompt 06 timeline consumption.
