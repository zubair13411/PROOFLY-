# Security & RBAC Permissions (Prompts 06–10)

## Workspace Isolation & Authentication Gates
All workspace collections (`transactions`, `evidence`, `checklists`, `matchingSuggestions`, `evidenceRelationships`, `complaints`, `invitations`, `shareLinks`, `activityEvents`) reside strictly beneath `/workspaces/{workspaceId}/...` and enforce verified membership:
- `request.auth != null`
- `request.auth.token.email_verified == true` for all mutations
- Active membership document verified at `/workspaces/{workspaceId}/members/{request.auth.uid}` (`status == 'active'`)
- Hard deletes are denied (`allow delete: if false`); records transition via `suspended`, `rejected`, `revoked`, `archived`, `resolved`, or `closed` states.

## Role Permissions Matrix
| Permission | Owner | Admin | Manager | Member | Viewer |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `intelligence:read` / `complaints:read` | Yes | Yes | Yes | Yes | Yes |
| `intelligence:suggest` | Yes | Yes | Yes | Yes | No |
| `relationships:confirm` / `suggestions:reject` | Yes | Yes | Yes | Yes | No |
| `complaints:create` / `complaints:update` / `complaints:resolve` | Yes | Yes | Yes | Yes | No |
| `complaints:assign` | Yes | Yes | Yes | **No** | No |
| `shareLinks:create` / `shareLinks:revoke` | Yes | Yes | Yes | **No** | No |
| `team:invite` / `team:role` / `team:suspend` | Yes | Yes | **No** | **No** | No |
| `workspace:transferOwnership` | Yes | **No** | **No** | **No** | No |

## Server-Enforced Invariants & Cryptographic Controls
- **Invitations & Share Tokens**: Bearer secrets are generated using Web Crypto CSPRNG (`crypto.getRandomValues`) and stored strictly as 64-character SHA-256 `tokenHash` digests.
- **Invitation Acceptance**: Enforces verified `request.auth.token.email` matching, non-owner target role, and atomic `getAfter` batch binding across `invitations/{invitationId}`, `members/{uid}`, and `users/{uid}/memberships/{workspaceId}`.
- **External Share Resolution**: Served exclusively through `POST /api/public/share-verify` using timing-safe SHA-256 verification via Firebase Admin SDK (`503 SHARE_VERIFICATION_REQUIRES_ADMIN_SDK` when IAM credentials are absent).
- **Evidence Storage Gateway & 4.2 MB Policy**: Direct client browser reads/writes against Firebase Storage are denied (`storage.rules`). All uploads, previews, downloads, and share files flow through server-authorized File Gateway endpoints (`POST /api/evidence/upload`, `GET /api/evidence/file`, `POST /api/public/share-file`). Individual evidence files are strictly capped at **4,200,000 bytes (4.2 MB decimal)** across frontend validation, Express, and Netlify synchronous buffered functions (capped at `6,000,000` JSON bytes to accommodate ~33% Base64 expansion safely under Netlify's 6 MiB limit).
- **CORS, Headers & AI Validation**: Exact origin allowlisting (no wildcard platform domains), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on APIs, Zod input/output schemas, 25s AI timeouts, and per-UID rate limits.
