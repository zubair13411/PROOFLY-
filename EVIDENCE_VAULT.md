# PROOFLY Evidence Vault Architecture (Prompt 05)

## Overview
The Evidence Vault provides workspace-scoped document upload, SHA-256 byte integrity recording, transaction linking, safe authenticated previewing, and soft-archive lifecycle management.

## Storage & Firestore Data Model
- **Binary Storage Path**: `workspaces/{workspaceId}/evidence/{evidenceId}/{safeFileName}`
- **Firestore Metadata**: `workspaces/{workspaceId}/evidence/{evidenceId}`
- **Transaction Join Links**: `workspaces/{workspaceId}/transactions/{transactionId}/evidenceLinks/{evidenceId}`
- **Append-Only Audit Events**: `workspaces/{workspaceId}/activityEvents/{eventId}`

## Supported Formats & Limits
- Allowed extensions & canonical MIME types:
  - `.pdf` (`application/pdf`)
  - `.jpg` / `.jpeg` (`image/jpeg`)
  - `.png` (`image/png`)
  - `.webp` (`image/webp`)
  - `.txt` (`text/plain`)
  - `.csv` (`text/csv`)
- Active maximum file size: **4.2 MB** (`4,200,000 bytes` declared in `src/utils/evidenceSizePolicy.ts` and enforced by both server and client gateways).
- Active JSON upload body envelope ceiling: **6,000,000 bytes** (`MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES`) to accommodate Base64 serialization overhead safely over HTTP.
- Disallowed formats (`.html`, `.svg`, `.js`, `.zip`, `.mbox`, `.eml`, `.docx`, `.xlsx`, executables, archives, and path traversal characters) are blocked client-side and on `/api/evidence/upload`.

## Upload Lifecycle & Server File Gateway
1. Client validates file extension, MIME type, byte size, and metadata (`src/utils/evidenceValidation.ts`).
2. Client encodes file to Base64 and dispatches an authenticated HTTP POST request with a verified Firebase Bearer token to `/api/evidence/upload`.
3. Server-side File Gateway (`handleEvidenceUpload()` in `src/server/handlers/evidenceGateway.ts`):
   - Authenticates caller UID and confirms active workspace membership.
   - Enforces 4.2 MB decoded file size and 6 MB JSON body limits.
   - Recomputes the authoritative **SHA-256** digest from raw stored bytes.
   - Uses atomic create-only Storage upload with exact generation capture and read-back verification.
   - Persists the authoritative `EvidenceRecord` document in Firestore with recorded SHA-256 digest.
4. **Orphan Prevention & Rollback**: If Firestore metadata creation fails after Storage upload, the server executes generation-pinned rollback (`deleteObject` with exact generation) so no orphaned blobs remain.

## SHA-256 Digest Semantics
- **Hash Recorded / Hash Matches**: Indicates the stored bytes match the SHA-256 digest computed upon upload.
- **Limitation**: A SHA-256 digest detects whether stored bytes changed since upload. It does **not** prove document origin, legal admissibility, or factual truthfulness.

## Safe File Preview
- Files are never loaded from unauthenticated public URLs or rendered as raw HTML.
- `fetchEvidenceBlob()` downloads bytes via authenticated server endpoint `/api/evidence/file`, creating ephemeral `URL.createObjectURL(blob)` references revoked cleanly on close/unmount.
- `.txt` previews decode up to `256 KB` inside `<pre>` React text bindings.
- `.csv` previews decode up to `256 KB` via `parseCsvPreviewRows()` into React JSX `<table>` bindings.

---

## Feature A — Local-First Evidence Import Center

### 1. Architectural Philosophy
The Evidence Import Center enables workspace operators to ingest multiple business evidence files (up to **25 files per batch**) from everyday business software exports.
- **Zero Paid APIs**: Uses 100% local, browser-side document processing and open-source utilities (`PapaParse`, native `TextDecoder`, and local PDF stream decompression).
- **Zero External Document Leaks**: Document contents, WhatsApp messages, and email texts are processed strictly in-memory on the client machine; no raw document content is ever transmitted to Gemini or third-party OCR/extraction services.
- **No Direct Gmail / WhatsApp Account Connections**: Operates on exported files (e.g. printed PDFs, exported chat TXT files, e-commerce order CSVs) without requesting intrusive OAuth or WhatsApp Business API tokens.

### 2. Supported Source Profiles
1. **Gmail Export**: Email messages and receipts printed or saved as PDF, exported text, or CSV.
2. **WhatsApp Export**: Exported chat `.txt` files and separate image/PDF media attachments.
3. **E-commerce Export**: Storefront order CSVs, invoice PDFs, packing slips, and customer receipts.
4. **Courier Export**: Courier consignment waybills, tracking CSV reports, and proof-of-delivery photos.
5. **Payment Export**: Payment gateway settlement CSVs, bank statements, bKash/Nagad slips, and refund receipts.
6. **Other Business Evidence**: General business files up to 4.2 MB each.

### 3. Local Document Parsing
- **Best-Effort PDF Stream Parser**: Local parser inspects PDF headers, checks `/Encrypt` dicts for password protection, bounds stream scanning (10 pages / 2 seconds), decompresses `/FlateDecode` streams, and extracts text tokens from standard `BT ... ET` operators. Documents using unsupported filters, compressed object streams (`/ObjStm`), custom font encodings, or lacking `BT ... ET` operators are flagged honestly for manual review rather than blindly marked as scanned; image-based PDFs without extractable text are flagged as scanned.
- **CSV Parser**: Powered by `PapaParse`, strips UTF-8 BOM, preserves raw imported cell values (including negative financial amounts and `+`-prefixed phone/reference numbers), maps common vendor headers, bounds processing to 250 rows, and flags ambiguous fields when multiple differing references appear. Formula-injection sanitization (`src/utils/csvSanitizer.ts`) is applied at the spreadsheet export boundary (`src/utils/csvExport.ts`), never altering original imported evidence bytes.
- **TXT & WhatsApp Parser**: Decodes UTF-8 with BOM and Bengali/Unicode support, parses WhatsApp timestamp and multiline patterns, extracts participant counts, and constructs concise privacy-safe summaries without dumping full message bodies into database descriptions.
- **Image Inspector**: Validates formats (`.jpg`, `.jpeg`, `.png`, `.webp`), analyzes filename and profile context, and preserves binary authenticity without claiming unperformed OCR.

### 4. Rule-Based Categorization & Identifier Extraction
- Generates transparent, deterministic category suggestions (`invoice`, `receipt`, `payment_proof`, `waybill`, `delivery_confirmation`, `customer_message`, `refund_proof`, `contract`, `photo_proof`, or `other`) accompanied by an explainable reason string.
- Extracts structured identifiers (`transactionReference`, `orderReference`, `invoiceNumber`, `paymentReference`, `courierTrackingNumber`, `customerName`, `amountMinor`, `currency`, and unambiguous `documentDate`).
- **Ambiguity Detection**: Whenever multiple competing values exist for an identifier (e.g. conflicting order IDs in a CSV), the field is left unassigned and candidate values are presented for operator selection.

### 5. Preflight Duplicate Detection
- Computes client-side preflight SHA-256 hash using Web Crypto `subtle.digest('SHA-256')`.
- Screens for identical byte duplicates within the current batch and queries the workspace's Firestore evidence collection using a single-field bounded query (`where('sha256', '==', hash)`).
- Defaults to skipping duplicate uploads, but allows an explicit operator override ("Import anyway").
- Client digest is treated solely as an import hint; server File Gateway independently recomputes authoritative SHA-256 upon upload.

### 6. Queue State Machine, Unknown-Outcome Reconciliation & Matching Integration
- State transitions: `queued` → `validating` → `analyzing` → `ready_for_review` → `approved` → `uploading` → `uploaded` → `matching` → `completed` (or `failed`, `cancelled`, `outcome_unknown`, `skipped`).
- **RBAC Enforcement**: Uses canonical `evidence:upload` permission for import access and `intelligence:suggest` for optional deterministic matching suggestions.
- Uploads approved items sequentially, one at a time, through `uploadEvidenceFile()` (`POST /api/evidence/upload`).
- **Ambiguous / Unknown Upload Outcome Protection**: Network timeouts, lost responses, and in-flight cancellations during upload/save transition the item to `outcome_unknown` and block automatic retries. Operators must reconcile against workspace Firestore records using the authoritative SHA-256 digest before retrying; if reconciliation fails, the item stays unresolved unless the operator explicitly confirms a manual retry.
- On successful upload, if the user possesses `intelligence:suggest` permission, the client runs `runMatchingForEvidence()` to generate deterministic matching suggestions. Matching failures never invalidate an already-persisted evidence upload.
- **Strict No-Auto-Confirmation Guarantee**: Matching suggestions remain strictly in pending review status; confirmed transaction linkages are never generated automatically without explicit operator confirmation.

---

## Feature C — Tamper-Evident Evidence Chain & Merkle Vault Tree

- **Ledger Scope**: Server-only append-only snapshot ledger under `_evidenceManifestLedgers/{workspaceId}/` protected by global default-deny `firestore.rules` (see `docs/EVIDENCE_INTEGRITY_CHAIN.md`).
- **Workspace UI Access**: Integrated into `/app/integrity?tab=chain` (`IntegrityPage.tsx` → `EvidenceIntegrityChain.tsx`) with direct shortcut navigation from the Evidence Vault toolbar.
- **Honest Boundaries**: Captures non-atomic paginated snapshots (`paged_scan_non_atomic`), preserves PII-free canonical leaves, and exports `proofly-verification-package-v1` JSON artifacts verifiable offline without calling Firebase or paid APIs.
