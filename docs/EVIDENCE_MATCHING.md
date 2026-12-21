# Deterministic Evidence Matching Engine

## Purpose
Assists operators in discovering which workspace transaction(s) an unlinked or newly uploaded Evidence Vault document likely belongs to, using explicit identifier precedence and bounded candidate queries.

## Identifier Precedence & Signals
`extractExplicitEvidenceIdentifiers` inspects both structured `evidence.referenceIdentifiers` and explicit filename/description patterns (using strict alphanumeric token boundaries):
1. `transactionId` (exact Firestore document ID)
2. `transactionReference` (e.g. `TX-2026-001`)
3. `orderReference` (e.g. `ORD-...`)
4. `invoiceNumber` (e.g. `INV-...`)
5. `paymentReference` (e.g. `PAY-...`)
6. `courierTrackingNumber`
7. `customerReference`
8. `sellerReference`
9. Multi-field corroboration: `customerName` / `customerEmail` / `customerPhone` + exact minor-unit `amountMinor` + `currency` + date proximity.

## Scoring & Status Classification
- `deterministicScore` (`0–100`): A deterministic priority ranking sum across matched signals—**not** a statistical confidence or probability.
- `conflict`: Triggered immediately when an identifier matches a transaction while another explicit identifier or currency/amount contradicts it (for example, matching `TX-2026-001` while `currency` differs from the transaction currency).
- `suggested`: Score `>= 50` with zero conflicting signals.
- `needs_review`: Score `>= 15` and `< 50` with zero conflicting signals.
- `confirmed` / `rejected`: Explicit human review outcomes persisted under `workspaces/{workspaceId}/matchingSuggestions/{suggestionId}`.

## Rejection Suppression & Atomic Confirmation
- **Rejection Suppression:** `evidenceUpdatedAtSnapshot` is stored on rejection. Subsequent deterministic scans suppress re-suggesting a rejected pair unless the evidence record is modified (`evidence.updatedAt !== evidenceUpdatedAtSnapshot`).
- **Atomic Confirmation (`confirmMatchingSuggestion`):** Updates `matchingSuggestions.matchingStatus = 'confirmed'`, appends `candidateTransactionId` to `evidence.transactionIds`, creates `transactions/{txId}/evidenceLinks/{evidenceId}`, increments `transaction.evidenceCount`, creates a confirmed `evidenceRelationships` edge, and writes an immutable `matching_confirmed` activity event in a single Firestore `writeBatch`.
