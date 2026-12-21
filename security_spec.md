# PROOFLY Firestore Security Specification (Phases 0–2)

## Phase 1 & 2: Relationship Mapping & Master Source of Truth
- **Identity Root**: `users/{uid}` (strict PII isolation: readable/writable only by owning verified user).
- **Tenant Root**: `workspaces/{workspaceId}` (isolated business tenant; `ownerUid` immutable after creation).
- **Authoritative RBAC Source**: `workspaces/{workspaceId}/members/{uid}` (`role`: `owner | admin | manager | member | viewer`, `status`: `active | invited | suspended`).
  - Rules NEVER rely on client-provided roles or custom claims (`request.auth.token.role`).
  - Access to every sub-resource (`transactions`, `activityEvents`, and upcoming modules) is derived synchronously via `get()` / `exists()` against `workspaces/{workspaceId}/members/{request.auth.uid}` and `workspaces/{workspaceId}`.
- **User Membership Directory**: `users/{uid}/memberships/{workspaceId}` is kept atomically in sync on workspace creation (`existsAfter` / `getAfter` batch guarantee).

## Data Invariants
1. No transaction or activity event can exist without an active parent `workspaces/{workspaceId}` document (`exists(...)`) and an active membership record for `request.auth.uid`.
2. Monetary values (`unitPriceMinor`, `totalAmountMinor`) are non-negative integers (`int`), `quantity > 0`, and `totalAmountMinor` matches `quantity * unitPriceMinor` within integer rounding.
3. Immutable audit & ownership fields (`id`, `workspaceId`, `ownerUid`, `createdBy`, `createdAt`, `joinedAt`, `actorUid`) cannot be altered after creation.
4. `createdAt` on create and `updatedAt` on update MUST equal `request.time`.
5. Unverified accounts (`request.auth.token.email_verified != true`) are blocked from workspace/transaction writes.
6. Archived transactions (`isArchived == true`) cannot be edited in place without an explicit `restore` action executed by `owner`, `admin`, or `manager`.
7. Reserved counter `evidenceCount` changes only in single-step (+/-1) atomic link batches; `unresolvedComplaintCount` changes only in single-step (+/-1) atomic complaint status/link batches.
8. Every `allow list` block binds `request.auth.uid` / membership lookup against the workspace path; blanket `isSignedIn()` reads are forbidden.
9. **Prompt 06 Intelligence & Complaints Invariants:**
   - `matchingSuggestions/{suggestionId}` cannot be confirmed or rejected by `viewer`; confirmations/rejections must stamp `reviewedBy == request.auth.uid` and `reviewedAt == request.time`.
   - `evidenceRelationships/{relationshipId}` cannot reference self (`targetType == 'evidence' && sourceEvidenceId == targetId`) and cannot be deleted permanently.
   - `complaints/{complaintId}` allows optional `transactionId == null` for unlinked complaints, enforces `complaints:assign` (`owner | admin | manager` only) whenever `assignedTo` / `assignedToName` changes, locks `createdBy`/`recordedAt`/`createdAt`, and forbids hard deletion.

## The "Dirty Dozen" Adversarial Payloads
1. **Shadow Role Escalation (`users/{uid}`):** `{ uid, email, displayName, status: "active", platformRole: "super_admin", createdAt, updatedAt }` -> MUST FAIL (`platformRole` locked to `"user"`).
2. **Ghost Field Injection (`workspaces/{wid}`):** Valid workspace payload plus `isEnterpriseBypass: true` -> MUST FAIL (`keys().hasOnly(...)`).
3. **Orphaned Membership Spoof (`users/{uid}/memberships/{otherWid}`):** Creating a membership index doc pointing to another user's workspace without atomic `workspaces/{otherWid}/members/{uid}` creation -> MUST FAIL (`existsAfter` / `getAfter` check).
4. **Cross-Tenant Transaction Read/Write:** User A (owner of `ws_a`) attempting `get`, `list`, `create`, or `update` on `workspaces/ws_b/transactions/{txId}` -> MUST FAIL (`hasActiveMembership(ws_b)` false).
5. **Viewer Write Escalation:** Active workspace member with `role == "viewer"` attempting to create or update a transaction, matching suggestion, relationship, or complaint -> MUST FAIL (tier check blocks `viewer`).
6. **Spoofed Creator / Owner UID:** Member creating a transaction or complaint with `createdBy: "someone_else"` -> MUST FAIL (`data.createdBy == request.auth.uid`).
7. **Client Timestamp Forgery:** Creating a transaction or complaint with `createdAt` set to a backdated client timestamp instead of `request.time` -> MUST FAIL (`data.createdAt == request.time`).
8. **Negative / Floating-Point Price Poisoning:** Creating a transaction with `unitPriceMinor: -500` or `totalAmountMinor: 12.34` -> MUST FAIL (`is int && >= 0`).
9. **Path ID Poisoning:** Targeting `workspaces/{1500-char-junk}/transactions/{bad$id}` -> MUST FAIL (`isValidId` rejects `> 128` chars or invalid characters).
10. **Immutable Field Tampering:** Updating an existing transaction, relationship, or complaint to change `createdBy`, `workspaceId`, or `createdAt` -> MUST FAIL (`affectedKeys().hasOnly(...)` + equality invariant).
11. **Unverified Email Write Bypass:** Signed-in user with `email_verified: false` attempting to create a workspace, transaction, relationship, or complaint -> MUST FAIL (`request.auth.token.email_verified == true`).
12. **Permanent Deletion / Counter Spoof / Member Assignment Bypass:** Attempting `deleteDoc` on transactions/evidence/complaints, updating `evidenceCount: 99`, or a `member` assigning a complaint (`assignedTo`) -> MUST FAIL (`allow delete: if false`, counter bounds, `owner|admin|manager` role check).
