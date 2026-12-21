# Evidence Intelligence Architecture (Prompt 06)

## Overview
PROOFLY's Core Evidence Intelligence Engine connects Evidence Vault records, canonical Transactions, Checklists, and Complaints inside a strictly tenant-isolated workspace boundary without relying on generative AI or heuristic black boxes.

All intelligence modules in Prompt 06 are **deterministic**:
1. **Evidence Matching Engine** (`src/utils/evidenceMatching.ts`, `src/services/intelligence/matchingService.ts`)
2. **Missing Evidence Intelligence Engine** (`src/utils/missingEvidenceIntelligence.ts`, `src/pages/app/ChecklistsPage.tsx`)
3. **Evidence Relationship Engine** (`src/utils/relationshipValidation.ts`, `src/services/intelligence/relationshipService.ts`)
4. **Transaction Timeline Engine** (`src/utils/transactionTimeline.ts`, `src/services/intelligence/timelineService.ts`)
5. **Complaint Intelligence Foundation** (`src/utils/complaintIntelligence.ts`, `src/services/intelligence/complaintService.ts`)
6. **Workspace Evidence Intelligence Overview** (`src/services/intelligence/intelligenceService.ts`, `src/pages/app/IntelligencePage.tsx`)
7. **Rule-Based Dispute Readiness Simulator** (`src/services/intelligence/disputeReadinessSimulator.ts`, `src/components/intelligence/DisputeReadinessSimulator.tsx`, documented in `docs/DISPUTE_READINESS_SIMULATOR.md`)
8. **Tamper-Evident Evidence Chain & Merkle Vault Tree** (`src/utils/evidenceMerkleTree.ts`, `src/server/evidenceManifestService.ts`, `src/components/evidence/EvidenceIntegrityChain.tsx`, documented in `docs/EVIDENCE_INTEGRITY_CHAIN.md`)

## Non-Negotiable Honest Boundaries
- **Human Review Required:** Matching suggestions and typed relationships never silently rewrite canonical transaction ledgers. Linking requires explicit operator confirmation (`relationships:confirm`).
- **SHA-256 & Merkle Snapshot Semantics:** Digest checks confirm only whether stored bytes differ from the hash computed at upload, and Merkle snapshots provide tamper-evident auditability over canonical metadata records (`paged_scan_non_atomic`). Neither certifies legal authenticity, external issuer validity, or third-party TSA notarization.
- **No Generative AI in Deterministic Intelligence & Simulator:** Gemini document extraction and narrative assistance are kept separate from deterministic matching, missing-evidence checks, Feature B's rule-based Dispute Readiness Simulator, and Feature C's Merkle Evidence Chain.
- **No Legal Conclusions:** Missing-proof, complaint readiness, and dispute readiness assessments report workflow documentation readiness only—never legal fault, liability, or dispute win probabilities.
