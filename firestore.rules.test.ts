import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

describe('Firestore Security Rules Structural Audit & Dirty Dozen Verification', () => {
  const rulesContent = fs.readFileSync(rulesPath, 'utf-8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8')) as {
    entities: Record<string, { required?: string[]; properties: Record<string, unknown> }>;
    firestore: Record<string, unknown>;
  };

  it('starts with rules_version 2 and global default-deny catch-all', () => {
    assert.match(rulesContent, /rules_version\s*=\s*'2';/);
    assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  });

  it('contains no blanket isSignedIn() list or read rules', () => {
    assert.equal(/allow\s+(read|list)\s*:\s*if\s+isSignedIn\(\)\s*;/.test(rulesContent), false);
    assert.equal(/allow\s+(read|write)\s*:\s*if\s+true\s*;/.test(rulesContent), false);
  });

  it('enforces email_verified == true and immutable fields across all user/workspace/transaction writes', () => {
    assert.match(rulesContent, /request\.auth\.token\.email_verified\s*==\s*true/);
    assert.match(rulesContent, /incoming\(\)\.createdBy\s*==\s*existing\(\)\.createdBy/);
    assert.match(rulesContent, /incoming\(\)\.createdAt\s*==\s*existing\(\)\.createdAt/);
    assert.match(rulesContent, /incoming\(\)\.workspaceId\s*==\s*existing\(\)\.workspaceId/);
    assert.match(rulesContent, /incoming\(\)\.evidenceCount\s*==\s*existing\(\)\.evidenceCount/);
  });

  it('blocks permanent deletion of transactions and workspaces via ordinary rules', () => {
    assert.match(rulesContent, /match \/transactions\/\{transactionId\}[\s\S]*allow delete:\s*if\s*false;/);
    assert.match(rulesContent, /match \/workspaces\/\{workspaceId\}[\s\S]*allow delete:\s*if\s*false;/);
  });

  it('secures every Firestore collection declared in firebase-blueprint.json', () => {
    const paths = Object.keys(blueprint.firestore);
    assert.ok(paths.includes('/users/{uid}'));
    assert.ok(paths.includes('/users/{uid}/memberships/{workspaceId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/members/{uid}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/transactions/{transactionId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/transactions/{transactionId}/evidenceLinks/{evidenceId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/transactions/{transactionId}/checklists/{itemId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/evidence/{evidenceId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/matchingSuggestions/{suggestionId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/evidenceRelationships/{relationshipId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/complaints/{complaintId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/activityEvents/{eventId}'));

    assert.match(rulesContent, /match \/users\/\{uid\}/);
    assert.match(rulesContent, /match \/memberships\/\{workspaceId\}/);
    assert.match(rulesContent, /match \/workspaces\/\{workspaceId\}/);
    assert.match(rulesContent, /match \/members\/\{uid\}/);
    assert.match(rulesContent, /match \/invitations\/\{invitationId\}/);
    assert.match(rulesContent, /match \/shareLinks\/\{shareId\}/);
    assert.match(rulesContent, /match \/transactions\/\{transactionId\}/);
    assert.match(rulesContent, /match \/evidenceLinks\/\{evidenceId\}/);
    assert.match(rulesContent, /match \/checklists\/\{itemId\}/);
    assert.match(rulesContent, /match \/evidence\/\{evidenceId\}/);
    assert.match(rulesContent, /match \/matchingSuggestions\/\{suggestionId\}/);
    assert.match(rulesContent, /match \/evidenceRelationships\/\{relationshipId\}/);
    assert.match(rulesContent, /match \/complaints\/\{complaintId\}/);
    assert.match(rulesContent, /match \/activityEvents\/\{eventId\}/);

    assert.ok(paths.includes('/workspaces/{workspaceId}/invitations/{invitationId}'));
    assert.ok(paths.includes('/workspaces/{workspaceId}/shareLinks/{shareId}'));
  });

  it('enforces Prompt 09 SHA-256 token hash validation, invite acceptance email binding, shareLink immutability, auditLogs server-only writes, and atomic ownership transfer', () => {
    assert.match(rulesContent, /data\.tokenHash\.matches\('\^\[a-f0-9\]\{64\}\$'\)/);
    assert.match(rulesContent, /existing\(\)\.email == request\.auth\.token\.email/);
    assert.match(rulesContent, /data\.expiresAtTimestamp is timestamp/);
    assert.match(rulesContent, /incoming\(\)\.expiresAtTimestamp > request\.time/);
    assert.match(rulesContent, /incoming\(\)\.expiresAtTimestamp <= request\.time \+ duration\.value\(31, 'd'\)/);
    assert.match(rulesContent, /request\.time < existing\(\)\.expiresAtTimestamp/);
    assert.match(rulesContent, /request\.time < get\(\/databases\/\$\(database\)\/documents\/workspaces\/\$\(workspaceId\)\/invitations\/\$\(incoming\(\)\.invitationId\)\)\.data\.expiresAtTimestamp/);
    assert.ok(blueprint.entities?.WorkspaceInvitation?.required?.includes('expiresAtTimestamp'));
    assert.match(rulesContent, /match \/invitations\/\{invitationId\}[\s\S]*allow delete:\s*if\s*false;/);
    assert.match(rulesContent, /match \/shareLinks\/\{shareId\}[\s\S]*allow delete:\s*if\s*false;/);
    assert.match(rulesContent, /existing\(\)\.ownerUid == request\.auth\.uid/);
    assert.ok(blueprint.firestore['/workspaces/{workspaceId}/auditLogs/{logId}']);
    assert.match(rulesContent, /match \/auditLogs\/\{logId\}[\s\S]*allow create:\s*if\s*false;[\s\S]*allow update:\s*if\s*false;[\s\S]*allow delete:\s*if\s*false;/);
    assert.match(rulesContent, /'analyst',\s*'contributor'/);
    assert.match(rulesContent, /'report',\s*'dispute_packet'/);
  });

  it('enforces Prompt 06 self-reference blocking, complaint assignment separation, and no delete on intelligence records', () => {
    assert.match(
      rulesContent,
      /!\(data\.targetType == 'evidence' && data\.sourceEvidenceId == data\.targetId\)/
    );
    assert.match(
      rulesContent,
      /hasWorkspaceRole\(workspaceId,\s*\['owner',\s*'admin',\s*'manager'\]\)/
    );
    assert.match(
      rulesContent,
      /match \/matchingSuggestions\/\{suggestionId\}[\s\S]*allow delete:\s*if\s*false;/
    );
    assert.match(
      rulesContent,
      /match \/evidenceRelationships\/\{relationshipId\}[\s\S]*allow delete:\s*if\s*false;/
    );
    assert.match(
      rulesContent,
      /match \/complaints\/\{complaintId\}[\s\S]*allow delete:\s*if\s*false;/
    );
    assert.match(
      rulesContent,
      /incoming\(\)\.unresolvedComplaintCount\s*==\s*existing\(\)\.unresolvedComplaintCount\s*\+\s*1/
    );
  });

  it('enforces Evidence Vault immutability, SHA-256 locking, checklist completion invariant, and Storage Rules defaults', () => {
    const storageRulesPath = path.resolve(process.cwd(), 'storage.rules');
    const storageRules = fs.readFileSync(storageRulesPath, 'utf-8');

    // Recorded SHA-256 digest cannot be altered once set
    assert.match(
      rulesContent,
      /existing\(\)\.sha256\s*==\s*''\s*\|\|\s*\(incoming\(\)\.sha256\s*==\s*existing\(\)\.sha256/
    );
    // Checklist completion requires linkedEvidenceIds.size() > 0
    assert.match(
      rulesContent,
      /incoming\(\)\.status\s*!=\s*'completed'\s*\|\|\s*incoming\(\)\.linkedEvidenceIds\.size\(\)\s*>\s*0/
    );
    // Permanent deletion of evidence and checklists is forbidden
    assert.match(rulesContent, /match \/evidence\/\{evidenceId\}[\s\S]*allow delete:\s*if\s*false;/);
    assert.match(rulesContent, /match \/checklists\/\{itemId\}[\s\S]*allow delete:\s*if\s*false;/);

    // Storage rules completely lock down direct browser client access (all reads/writes handled via Admin File Gateway)
    assert.match(storageRules, /rules_version\s*=\s*'2';/);
    assert.match(storageRules, /match \/\{allPaths=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
    assert.match(
      storageRules,
      /match \/workspaces\/\{workspaceId\}\/evidence\/\{evidenceId\}\/\{fileName\}\s*\{\s*allow read, write: if false;\s*\}/
    );
    assert.equal(/allow\s+(read|write|create|update|delete)\s*:\s*if\s+isVerifiedUser/.test(storageRules), false);
    assert.equal(/allow\s+(read|write)\s*:\s*if\s+true/.test(storageRules), false);
  });

  it('documents and guards all Dirty Dozen adversarial vectors', () => {
    // 1. Shadow platformRole locked to 'user'
    assert.match(rulesContent, /data\.platformRole\s*==\s*'user'/);
    // 2. Ghost fields blocked via keys().hasOnly()
    assert.match(rulesContent, /data\.keys\(\)\.hasOnly\(/);
    // 3. Orphaned membership blocked via existsAfter & getAfter
    assert.match(rulesContent, /existsAfter\(/);
    assert.match(rulesContent, /getAfter\(/);
    // 4. Cross-tenant isolation via hasActiveMembership
    assert.match(rulesContent, /hasActiveMembership\(workspaceId\)/);
    // 5. Viewer write escalation blocked via hasWorkspaceRole
    assert.match(rulesContent, /hasWorkspaceRole\(workspaceId,\s*\['owner',\s*'admin',\s*'manager',[^\]]*'member'\]\)/);
    // 6. Temporal integrity via request.time
    assert.match(rulesContent, /incoming\(\)\.createdAt\s*==\s*request\.time/);
    assert.match(rulesContent, /incoming\(\)\.updatedAt\s*==\s*request\.time/);
  });

  it('enforces server-authoritative integrity verification: denies all client writes on integrityChecks and locks integrityStatus/lastIntegrityCheckAt on evidence updates', () => {
    assert.match(
      rulesContent,
      /match \/integrityChecks\/\{checkId\}[\s\S]*allow create:\s*if\s*false;[\s\S]*allow update:\s*if\s*false;[\s\S]*allow delete:\s*if\s*false;/
    );

    const evidenceBlockMatch = rulesContent.match(
      /match \/evidence\/\{evidenceId\}\s*\{([\s\S]*?)allow delete:\s*if\s*false;\s*\}/
    );
    assert.ok(evidenceBlockMatch, 'Expected match /evidence/{evidenceId} block');
    const evidenceBlock = evidenceBlockMatch[1];

    // Integrity status fields are strictly immutable for client updates
    assert.match(evidenceBlock, /incoming\(\)\.integrityStatus\s*==\s*existing\(\)\.integrityStatus/);
    assert.match(
      evidenceBlock,
      /incoming\(\)\.lastIntegrityCheckAt\s*==\s*existing\(\)\.lastIntegrityCheckAt/
    );
    assert.equal(/'integrityStatus'/.test(evidenceBlock.split('allow update:')[1] || ''), false);
    assert.equal(/'lastIntegrityCheckAt'/.test(evidenceBlock.split('allow update:')[1] || ''), false);

    // Legitimate unrelated evidence update actions remain intact
    assert.match(evidenceBlock, /'category',\s*'description',\s*'documentDate',\s*'referenceIdentifiers',\s*'reviewStatus'/);
    assert.match(evidenceBlock, /'transactionIds',\s*'primaryTransactionId'/);
    assert.match(evidenceBlock, /'isArchived',\s*'reviewStatus',\s*'archivedAt',\s*'archivedBy'/);
  });

  it('denies all direct client evidence creation in firestore.rules while preserving read and update rules', () => {
    const draftRulesContent = fs.readFileSync(
      path.resolve(process.cwd(), 'DRAFT_firestore.rules'),
      'utf-8'
    );
    for (const content of [rulesContent, draftRulesContent]) {
      const evidenceBlockMatch = content.match(
        /match \/evidence\/\{evidenceId\}\s*\{([\s\S]*?)allow delete:\s*if\s*false;\s*\}/
      );
      assert.ok(evidenceBlockMatch, 'Expected match /evidence/{evidenceId} block');
      const evidenceBlock = evidenceBlockMatch[1];

      assert.match(evidenceBlock, /allow get:\s*if\s*isValidId\(workspaceId\)/);
      assert.match(evidenceBlock, /allow list:\s*if\s*isValidId\(workspaceId\)/);
      assert.match(evidenceBlock, /allow create:\s*if\s*false;/);
      assert.match(evidenceBlock, /allow update:\s*if\s*isValidId\(workspaceId\)/);
      assert.match(evidenceBlock, /'category',\s*'description',\s*'documentDate',\s*'referenceIdentifiers',\s*'reviewStatus'/);
      assert.match(evidenceBlock, /'transactionIds',\s*'primaryTransactionId'/);
      assert.match(evidenceBlock, /'isArchived',\s*'reviewStatus',\s*'archivedAt',\s*'archivedBy'/);
    }
  });

  it('denies all client access to server-only uploadIdempotency ledger and documents it in firebase-blueprint.json', () => {
    const draftRulesContent = fs.readFileSync(
      path.resolve(process.cwd(), 'DRAFT_firestore.rules'),
      'utf-8'
    );
    const blueprint = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf-8')
    ) as { entities?: Record<string, unknown>; firestore?: Record<string, unknown> };

    assert.ok(blueprint.entities?.UploadIdempotencyRecord);
    assert.ok(blueprint.firestore?.['/workspaces/{workspaceId}/uploadIdempotency/{idempotencyKey}']);

    for (const content of [rulesContent, draftRulesContent]) {
      assert.match(
        content,
        /match \/uploadIdempotency\/\{idempotencyKey\}\s*\{[\s\S]*allow get:\s*if\s*false;[\s\S]*allow list:\s*if\s*false;[\s\S]*allow create:\s*if\s*false;[\s\S]*allow update:\s*if\s*false;[\s\S]*allow delete:\s*if\s*false;/
      );
    }
  });

  it('secures Feature I riskFindings, append-only reviewEvents, and riskRadarScans across firestore.rules, DRAFT_firestore.rules, and firebase-blueprint.json', () => {
    const draftRulesContent = fs.readFileSync(
      path.resolve(process.cwd(), 'DRAFT_firestore.rules'),
      'utf-8'
    );

    assert.ok(blueprint.entities?.RiskFinding);
    assert.ok(blueprint.entities?.RiskFinding?.properties?.lastReviewEventId);
    assert.ok(blueprint.entities?.RiskReviewEvent);
    assert.ok(blueprint.entities?.RiskRadarScan);
    assert.ok(blueprint.firestore?.['/workspaces/{workspaceId}/riskFindings/{findingId}']);
    assert.ok(blueprint.firestore?.['/workspaces/{workspaceId}/riskFindings/{findingId}/reviewEvents/{eventId}']);
    assert.ok(blueprint.firestore?.['/workspaces/{workspaceId}/riskRadarScans/{scanId}']);

    for (const content of [rulesContent, draftRulesContent]) {
      assert.match(content, /function isValidRiskStatusTransition\(/);
      assert.match(content, /function isValidRiskReviewAction\(/);
      assert.match(content, /function isValidRiskFinding\(/);
      assert.match(content, /function isValidRiskReviewEvent\(/);
      assert.match(content, /function isAtomicFindingReviewEvent\(/);
      assert.match(content, /function isAtomicFindingReviewEventParent\(/);
      assert.match(content, /function isValidRiskRadarScan\(/);

      // Synchronized review-state transition matrix (confirmed_anomaly -> false_positive allowed; no shortcut to open)
      assert.match(
        content,
        /fromStatus == 'acknowledged' && \(toStatus in \['under_review', 'confirmed_anomaly', 'false_positive', 'resolved'\]\)/
      );
      assert.match(
        content,
        /fromStatus == 'under_review' && \(toStatus in \['confirmed_anomaly', 'false_positive', 'resolved'\]\)/
      );
      assert.match(
        content,
        /fromStatus == 'confirmed_anomaly' && \(toStatus in \['under_review', 'resolved', 'false_positive'\]\)/
      );

      const findingsMatch = content.match(
        /match \/riskFindings\/\{findingId\}\s*\{([\s\S]*?)match \/reviewEvents\/\{eventId\}/
      );
      assert.ok(findingsMatch, 'Expected match /riskFindings/{findingId} block');
      const findingsBlock = findingsMatch[1];

      assert.match(findingsBlock, /hasWorkspaceRole\(workspaceId,\s*\['owner',\s*'admin',\s*'manager',\s*'analyst',\s*'member'\]\)/);
      assert.match(findingsBlock, /incoming\(\)\.status\s*==\s*'open'/);
      assert.match(findingsBlock, /incoming\(\)\.reviewHistory\.size\(\)\s*==\s*0/);
      assert.match(findingsBlock, /incoming\(\)\.reviewHistory\s*==\s*existing\(\)\.reviewHistory/);
      assert.match(findingsBlock, /isValidRiskStatusTransition\(existing\(\)\.status,\s*incoming\(\)\.status\)/);
      assert.match(findingsBlock, /existsAfter\(\/databases\/\$\(database\)\/documents\/workspaces\/\$\(workspaceId\)\/riskFindings\/\$\(findingId\)\/reviewEvents\/\$\(incoming\(\)\.lastReviewEventId\)\)/);
      assert.match(findingsBlock, /isAtomicFindingReviewEvent\(/);

      const reviewEventsMatch = content.match(
        /match \/reviewEvents\/\{eventId\}\s*\{([\s\S]*?)allow delete:\s*if\s*false;\s*\}/
      );
      assert.ok(reviewEventsMatch, 'Expected match /reviewEvents/{eventId} block');
      const reviewEventsBlock = reviewEventsMatch[1];
      assert.match(reviewEventsBlock, /isValidRiskReviewEvent\(incoming\(\),\s*workspaceId,\s*findingId,\s*eventId\)/);
      assert.match(reviewEventsBlock, /incoming\(\)\.reviewerUid\s*==\s*request\.auth\.uid/);
      assert.match(reviewEventsBlock, /incoming\(\)\.createdAt\s*==\s*request\.time/);
      assert.match(reviewEventsBlock, /isAtomicFindingReviewEventParent\(/);
      assert.match(reviewEventsBlock, /allow update:\s*if\s*false;/);

      const scansMatch = content.match(
        /match \/riskRadarScans\/\{scanId\}\s*\{([\s\S]*?)allow delete:\s*if\s*false;\s*\}/
      );
      assert.ok(scansMatch, 'Expected match /riskRadarScans/{scanId} block');
      assert.match(scansMatch[1], /allow update:\s*if\s*false;/);
    }
  });

  it('keeps firestore.rules and DRAFT_firestore.rules synchronized and enforces isValidEvidenceRecord on evidence updates', () => {
    const draftRulesContent = fs.readFileSync(
      path.resolve(process.cwd(), 'DRAFT_firestore.rules'),
      'utf-8'
    );
    assert.equal(
      rulesContent,
      draftRulesContent,
      'firestore.rules and DRAFT_firestore.rules should remain synchronized'
    );
    assert.match(rulesContent, /function toFloat\(value\)/);
    assert.match(
      rulesContent,
      /\(toFloat\(data\.quantity\)\s*\*\s*toFloat\(data\.unitPriceMinor\)\s*-\s*toFloat\(data\.totalAmountMinor\)\)\s*<=\s*1\.0/
    );
    assert.match(
      rulesContent,
      /\(toFloat\(data\.totalAmountMinor\)\s*-\s*toFloat\(data\.quantity\)\s*\*\s*toFloat\(data\.unitPriceMinor\)\)\s*<=\s*1\.0/
    );

    const evidenceBlockMatch = rulesContent.match(
      /match \/evidence\/\{evidenceId\}\s*\{([\s\S]*?)allow delete:\s*if\s*false;\s*\}/
    );
    assert.ok(evidenceBlockMatch, 'Expected match /evidence/{evidenceId} block');
    const evidenceBlock = evidenceBlockMatch[1];

    assert.match(
      evidenceBlock,
      /isValidEvidenceRecord\(incoming\(\),\s*workspaceId,\s*evidenceId\)/
    );
    assert.match(
      evidenceBlock,
      /incoming\(\)\.extractionStatus\s*==\s*existing\(\)\.extractionStatus/
    );
  });

  it('wires both Firestore and Storage emulator suites into CI while preserving project and named database identifiers', () => {
    const workflowContent = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/firestore-emulator-tests.yml'),
      'utf-8'
    );
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8')
    ) as { scripts?: Record<string, string> };
    const firebaseJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf-8')
    ) as {
      firestore?: Array<{ database?: string }>;
      storage?: { rules?: string };
      emulators?: { firestore?: { port?: number }; storage?: { port?: number } };
    };
    const appletConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8')
    ) as { projectId?: string; firestoreDatabaseId?: string };

    assert.equal(appletConfig.projectId, 'cohesive-listener-vt8c4');
    assert.equal(
      appletConfig.firestoreDatabaseId,
      'ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d'
    );
    assert.equal(
      firebaseJson.firestore?.[0]?.database,
      'ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d'
    );
    assert.equal(firebaseJson.storage?.rules, 'storage.rules');
    assert.equal(firebaseJson.emulators?.firestore?.port, 8088);
    assert.equal(firebaseJson.emulators?.storage?.port, 9199);

    assert.equal(
      pkg.scripts?.['test:rules:emulators'],
      'firebase emulators:exec --project cohesive-listener-vt8c4 --only firestore,storage "node scripts/run-tests.mjs --suite=emulators"'
    );

    assert.match(workflowContent, /java-version:\s*'21'/);
    assert.match(workflowContent, /node-version:\s*'24'/);
    assert.match(workflowContent, /run:\s*npm ci/);
    assert.match(workflowContent, /run:\s*npm run test:rules:emulators/);
    assert.equal(/firebase\s+deploy/.test(workflowContent), false);
    assert.equal(/secrets\./.test(workflowContent), false);
  });

  it('enforces bidirectional atomic counter integrity for evidenceCount and unresolvedComplaintCount across rules and blueprint', () => {
    const txProps = (blueprint.entities?.Transaction?.properties ?? {}) as Record<string, unknown>;
    assert.ok(txProps.lastEvidenceLinkId);
    assert.ok(txProps.lastComplaintId);

    assert.match(rulesContent, /function isUnresolvedComplaintStatus\(status\)/);
    assert.match(rulesContent, /function isAtomicEvidenceCountIncrement\(/);
    assert.match(rulesContent, /function isAtomicEvidenceCountDecrementOrZero\(/);
    assert.match(rulesContent, /function isAtomicComplaintCountIncrement\(/);
    assert.match(rulesContent, /function isAtomicComplaintCountDecrementOrZero\(/);

    assert.match(rulesContent, /incoming\(\)\.evidenceCount == existing\(\)\.evidenceCount \+ 1 &&[\s\S]*evidenceLinks\/\$\(incoming\(\)\.lastEvidenceLinkId\)/);
    assert.match(rulesContent, /incoming\(\)\.unresolvedComplaintCount == existing\(\)\.unresolvedComplaintCount \+ 1 &&[\s\S]*complaints\/\$\(incoming\(\)\.lastComplaintId\)/);
    assert.match(rulesContent, /isAtomicEvidenceCountIncrement\(workspaceId, transactionId, evidenceId\)/);
    assert.match(rulesContent, /isAtomicEvidenceCountDecrementOrZero\(workspaceId, transactionId, evidenceId\)/);
    assert.match(rulesContent, /isAtomicComplaintCountIncrement\(workspaceId, incoming\(\)\.transactionId, complaintId\)/);
    assert.match(rulesContent, /isAtomicComplaintCountDecrementOrZero\(workspaceId, incoming\(\)\.transactionId, complaintId\)/);
  });
});

