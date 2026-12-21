# PROOFLY — Feature C: Tamper-Evident Evidence Chain & Merkle Vault Tree

## 1. Purpose & Honest Terminology
PROOFLY's **Tamper-Evident Evidence Chain & Merkle Vault Tree** creates cryptographically verifiable snapshots of a workspace's Evidence Vault records, chains snapshots append-only by hash, generates compact Merkle inclusion proofs, detects post-snapshot vault drift, and exports portable JSON verification packages that can be verified offline without network access.

This system provides **tamper-evidence**, NOT:
- Tamper-proofing against privileged operators with direct Firebase project IAM write access.
- A blockchain, distributed consensus network, or external trusted timestamping authority (TSA).
- Legal certification, court admissibility, or proof of third-party document authorship/authenticity.

---

## 2. Cryptographic Format & Versioning
Defined in `src/types/evidenceManifest.ts` and `src/utils/evidenceMerkleTree.ts`:

- **Canonicalization Version:** `evidence-canonical-v1`
- **Merkle Format Version:** `merkle-sha256-v1`
- **Portable Package Version:** `proofly-verification-package-v1`
- **Hash Algorithm:** Native `node:crypto` SHA-256 on the server (`serverSha256Hex`) paired with a bit-for-bit identical pure TypeScript FIPS 180-4 UTF-8 SHA-256 (`pureSha256Utf8Hex`) for synchronous offline client verification.

### Domain Separation Prefixes
- Evidence leaf hash: `SHA-256("PROOFLY_EVIDENCE_LEAF_V1\0" + canonicalLeafJson)`
- Merkle internal node: `SHA-256("PROOFLY_MERKLE_NODE_V1\0" + leftHex + "|" + rightHex)`
- Empty Merkle root (0 leaves): `SHA-256("PROOFLY_MERKLE_EMPTY_V1")`
- Manifest header hash: `SHA-256("PROOFLY_MANIFEST_V1\0" + canonicalManifestPayloadJson)`

### Canonical Evidence Leaf Payload (`CanonicalEvidenceLeafV1`)
- Sorted strictly by UTF-16 code-unit order on `evidenceId` (never locale-dependent `localeCompare`).
- Deduplicates and sorts `transactionIds`.
- Normalizes timestamps to UTC ISO-8601 strings (`toISOString()`).
- Explicitly marks missing digests (`__MISSING_SHA256__`) and flags malformed digests (`INVALID_SHA256:...`) without halting snapshot capture, reporting exact coverage counters on the manifest.
- **Privacy Guarantee:** Customer PII fields (`customerName`, `customerEmail`, `customerPhone`) and mutable free-text `description` fields are excluded from canonical leaves and portable packages.

### Merkle Construction Rules
- Binary SHA-256 Merkle tree built bottom-up from ordered leaves (`leafIndex = 0 .. n-1`).
- Odd node count at any tree level duplicates the final hash at that level (`H(last || last)`).

---

## 3. Server-Only Append-Only Storage Model
Stored under `_evidenceManifestLedgers/{workspaceId}/` via Firebase Admin SDK on the named Firestore database (`ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d`):

- `_evidenceManifestLedgers/{workspaceId}/state/head` (`EvidenceChainHeadState`)
- `_evidenceManifestLedgers/{workspaceId}/manifests/{manifestId}` (`EvidenceManifestRecord`)
- `_evidenceManifestLedgers/{workspaceId}/manifests/{manifestId}/leaves/leaf_{000000}` (`EvidenceManifestLeafRecord`)

`firestore.rules` starts with global default-deny (`allow read, write: if false;`), blocking all browser client reads and writes to `_evidenceManifestLedgers` automatically.

### Safe Snapshot Lifecycle & Anti-Fork Guarantee
1. Idempotency check on `clientRequestId` prevents duplicate manifest creation on network retries.
2. Complete paginated evidence scan (`limit(200)` ordered by document ID) marks `snapshotConsistency = "paged_scan_non_atomic"`. Truncated scans refuse publication rather than sealing incomplete snapshots.
3. Manifest header is written initially as `status: "building"`.
4. Canonical leaves are staged in batches of `<= 400` and leaf count is verified before finalization.
5. An atomic Firestore transaction reads `state/head`, verifies no concurrent snapshot changed `latestSequenceNumber` or `latestManifestHash`, flips `status: "complete"`, and advances `state/head` and `activityEvents`.
6. On conflict (`409 MANIFEST_CHAIN_HEAD_CONFLICT`) or staging error, ONLY that builder's `manifestId` leaves are cleaned up and the builder record is explicitly marked `abandoned` or `failed` with `staleCleanupAttempted` / `staleCleanupSucceeded` flags.

---

## 4. Authenticated API & Netlify Function Parity
Registered in `src/server/expressApp.ts`, `netlify/functions/evidence-manifests*.ts`, and `netlify.toml`:

- `GET /api/evidence/manifests` — List chain head & workspace manifests (`integrity:read` + `evidence:read`)
- `POST /api/evidence/manifests/create` — Seal new snapshot (`integrity:recheck` + `evidence:recheck_integrity`; rejects `viewer` with `403`, rejects client-supplied cryptographic outputs or actor spoofing with `400`)
- `GET /api/evidence/manifests/detail` — Fetch manifest header, chain head, and ordered leaves (`integrity:read` + `evidence:read`)
- `POST /api/evidence/manifests/verify` — Full server cryptographic verification & finding emission (`integrity:read` + `evidence:read`)
- `POST /api/evidence/manifests/compare` — Compare snapshot against current workspace Evidence Vault (`integrity:read` + `evidence:read`)
- `GET /api/evidence/manifests/proof` — Generate Merkle inclusion proof for a specific `evidenceId` (`integrity:read` + `evidence:read`)
- `GET /api/evidence/manifests/export` — Export `proofly-verification-package-v1` portable JSON (`integrity:read` + `evidence:read`)

All endpoints pass through `consumeRateLimit` (`src/server/rateLimiterService.ts`) failing closed with HTTP `503` when rate-limit backend/secrets are unavailable in production, and returning HTTP `429` when exceeded.

---

## 5. Known Operational Limitations
1. **`paged_scan_non_atomic`:** Large Firestore evidence collections cannot be read inside a single multi-document read transaction without size limits; files modified during scan capture appear in the following snapshot.
2. **Metadata & Recorded Digest Snapshot:** Manifest creation and verification operate over Firestore metadata and upload-time SHA-256 digests without automatically streaming every Storage object. Live Storage byte verification uses existing `POST /api/evidence/recheck-integrity`.
3. **Privileged Operator Boundary:** Firebase project owners or Admin SDK runtime environments with direct Firestore access remain inside the trust boundary; PROOFLY detects tampering after publication rather than preventing database administrators from deleting collections directly.
