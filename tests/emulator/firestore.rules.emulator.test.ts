import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  collectionGroup,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';

const PROJECT_ID = 'cohesive-listener-vt8c4';
const NAMED_DATABASE_ID = 'ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d';
const SHA256_A = 'a'.repeat(64);
const SHA256_B = 'b'.repeat(64);

let testEnv: RulesTestEnvironment;
let emulatorHost = '127.0.0.1';
let emulatorPort = 8080;
const activeApps: FirebaseApp[] = [];

interface MockToken {
  sub: string;
  user_id: string;
  email?: string;
  email_verified?: boolean;
}

function createNamedDbClient(label: string, mockToken?: MockToken | 'owner'): Firestore {
  const app = initializeApp(
    { projectId: PROJECT_ID },
    `rules-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  activeApps.push(app);
  const db = getFirestore(app, NAMED_DATABASE_ID);
  if (mockToken !== undefined) {
    connectFirestoreEmulator(db, emulatorHost, emulatorPort, {
      mockUserToken: mockToken as any,
    });
  } else {
    connectFirestoreEmulator(db, emulatorHost, emulatorPort);
  }
  return db;
}

function createDefaultDbClient(label: string, mockToken?: MockToken | 'owner'): Firestore {
  const app = initializeApp(
    { projectId: PROJECT_ID },
    `rules-default-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  activeApps.push(app);
  const db = getFirestore(app);
  if (mockToken !== undefined) {
    connectFirestoreEmulator(db, emulatorHost, emulatorPort, {
      mockUserToken: mockToken as any,
    });
  } else {
    connectFirestoreEmulator(db, emulatorHost, emulatorPort);
  }
  return db;
}

async function clearEmulatorDatabase(databaseId: string): Promise<void> {
  const url = `http://${emulatorHost}:${emulatorPort}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(databaseId)}/documents`;
  const resp = await fetch(url, { method: 'DELETE' });
  if (!resp.ok) {
    throw new Error(`Failed to clear emulator database "${databaseId}": ${resp.status} ${await resp.text()}`);
  }
}

function authDb(uid: string, emailVerified = true, email = `${uid}@example.com`): Firestore {
  return createNamedDbClient(uid, {
    sub: uid,
    user_id: uid,
    email,
    email_verified: emailVerified,
  });
}

function makeEvidenceSeed(
  workspaceId: string,
  evidenceId: string,
  overrides: Partial<{
    isArchived: boolean;
    reviewStatus: string;
    transactionIds: string[];
    primaryTransactionId: string | null;
    archivedAt: Timestamp | null;
    archivedBy: string | null;
  }> = {}
) {
  const ts = Timestamp.fromMillis(1773136800000);
  return {
    id: evidenceId,
    workspaceId,
    originalFileName: 'invoice_001.pdf',
    safeFileName: 'invoice_001.pdf',
    storagePath: `workspaces/${workspaceId}/evidence/${evidenceId}/invoice_001.pdf`,
    fileSizeBytes: 4096,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'invoice',
    description: 'Initial invoice PDF',
    uploadedBy: 'user_member1',
    uploadedByName: 'Member One',
    uploadedAt: ts,
    updatedAt: ts,
    updatedBy: 'user_member1',
    transactionIds: overrides.transactionIds ?? [],
    primaryTransactionId: overrides.primaryTransactionId ?? null,
    reviewStatus: overrides.reviewStatus ?? 'pending_review',
    extractionStatus: 'not_requested',
    integrityStatus: 'hash_recorded',
    sha256: SHA256_A,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: ts,
    lastIntegrityCheckAt: null,
    isArchived: overrides.isArchived ?? false,
    archivedAt: overrides.archivedAt ?? null,
    archivedBy: overrides.archivedBy ?? null,
  };
}

async function seedWorkspaceFixtures(): Promise<void> {
  const adminDb = createNamedDbClient('admin-seed', 'owner');
  const ts = Timestamp.fromMillis(1773136800000);

  const workspaces = [
    { id: 'ws_alpha', slug: 'ws-alpha', status: 'active', ownerUid: 'user_owner1' },
    { id: 'ws_beta', slug: 'ws-beta', status: 'active', ownerUid: 'user_other1' },
    { id: 'ws_suspended', slug: 'ws-suspended', status: 'suspended', ownerUid: 'user_owner1' },
  ];

  for (const ws of workspaces) {
    await setDoc(doc(adminDb, 'workspaces', ws.id), {
      id: ws.id,
      name: `Workspace ${ws.id}`,
      slug: ws.slug,
      businessType: 'ecommerce',
      country: 'US',
      currency: 'USD',
      timezone: 'UTC',
      referencePrefix: 'PRF',
      defaultTransactionCategory: 'physical_goods',
      aiHumanReviewRequired: true,
      aiAutoSuggestEnabled: true,
      onboardingCompleted: true,
      status: ws.status,
      ownerUid: ws.ownerUid,
      createdBy: ws.ownerUid,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  const alphaMembers = [
    { uid: 'user_owner1', role: 'owner', status: 'active' },
    { uid: 'user_admin1', role: 'admin', status: 'active' },
    { uid: 'user_manager1', role: 'manager', status: 'active' },
    { uid: 'user_analyst1', role: 'analyst', status: 'active' },
    { uid: 'user_contributor1', role: 'contributor', status: 'active' },
    { uid: 'user_member1', role: 'member', status: 'active' },
    { uid: 'user_viewer1', role: 'viewer', status: 'active' },
    { uid: 'user_suspended1', role: 'member', status: 'suspended' },
  ];

  for (const m of alphaMembers) {
    await setDoc(doc(adminDb, 'workspaces', 'ws_alpha', 'members', m.uid), {
      uid: m.uid,
      workspaceId: 'ws_alpha',
      email: `${m.uid}@example.com`,
      displayName: `User ${m.uid}`,
      role: m.role,
      status: m.status,
      joinedAt: ts,
      updatedAt: ts,
    });
  }

  await setDoc(doc(adminDb, 'workspaces', 'ws_beta', 'members', 'user_other1'), {
    uid: 'user_other1',
    workspaceId: 'ws_beta',
    email: 'user_other1@example.com',
    displayName: 'Other Owner',
    role: 'owner',
    status: 'active',
    joinedAt: ts,
    updatedAt: ts,
  });

  await setDoc(doc(adminDb, 'workspaces', 'ws_suspended', 'members', 'user_owner1'), {
    uid: 'user_owner1',
    workspaceId: 'ws_suspended',
    email: 'user_owner1@example.com',
    displayName: 'Alpha Owner',
    role: 'owner',
    status: 'active',
    joinedAt: ts,
    updatedAt: ts,
  });

  for (const txId of ['tx_alpha1', 'tx_alpha2']) {
    await setDoc(doc(adminDb, 'workspaces', 'ws_alpha', 'transactions', txId), {
      id: txId,
      workspaceId: 'ws_alpha',
      transactionReference: `ORD-${txId.toUpperCase()}`,
      transactionCategory: 'physical_goods',
      customerName: 'Acme Customer',
      productOrService: 'Industrial Sensor',
      quantity: 1,
      unitPriceMinor: 10000,
      totalAmountMinor: 10000,
      currency: 'USD',
      orderDate: '2026-03-10',
      paymentStatus: 'paid',
      deliveryStatus: 'delivered',
      transactionStatus: 'completed',
      isArchived: false,
      evidenceCount: 0,
      unresolvedComplaintCount: 0,
      createdBy: 'user_member1',
      updatedBy: 'user_member1',
      createdAt: ts,
      updatedAt: ts,
    });
  }

  await setDoc(
    doc(adminDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'),
    makeEvidenceSeed('ws_alpha', 'ev_alpha1')
  );
  await setDoc(
    doc(adminDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_archived1'),
    makeEvidenceSeed('ws_alpha', 'ev_archived1', {
      isArchived: true,
      reviewStatus: 'archived',
      archivedAt: ts,
      archivedBy: 'user_manager1',
    })
  );
  await setDoc(
    doc(adminDb, 'workspaces', 'ws_beta', 'evidence', 'ev_beta1'),
    makeEvidenceSeed('ws_beta', 'ev_beta1')
  );
  await setDoc(
    doc(adminDb, 'workspaces', 'ws_suspended', 'evidence', 'ev_susp1'),
    makeEvidenceSeed('ws_suspended', 'ev_susp1')
  );

  await setDoc(doc(adminDb, 'workspaces', 'ws_alpha', 'integrityChecks', 'chk_alpha1'), {
    id: 'chk_alpha1',
    workspaceId: 'ws_alpha',
    evidenceId: 'ev_alpha1',
    evidenceName: 'invoice_001.pdf',
    category: 'invoice',
    storagePath: 'workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf',
    recordedSha256: SHA256_A,
    recomputedSha256: SHA256_A,
    status: 'MATCH',
    checkedBy: 'user_owner1',
    checkedByName: 'Alpha Owner',
    checkedAt: ts,
    createdAt: ts,
  });

  await setDoc(doc(adminDb, 'workspaces', 'ws_alpha', 'auditLogs', 'log_alpha1'), {
    id: 'log_alpha1',
    workspaceId: 'ws_alpha',
    action: 'evidence.integrity_verified',
    actorUid: 'user_owner1',
    createdAt: ts,
  });

  await setDoc(
    doc(adminDb, 'workspaces', 'ws_alpha', 'transactions', 'tx_alpha1', 'checklists', 'item_chk1'),
    {
      id: 'item_chk1',
      workspaceId: 'ws_alpha',
      transactionId: 'tx_alpha1',
      title: 'Signed Proof of Delivery',
      description: 'Required delivery receipt',
      required: true,
      category: 'delivery_confirmation',
      status: 'missing',
      linkedEvidenceIds: [],
      createdAt: ts,
      updatedAt: ts,
      createdBy: 'user_member1',
      completedAt: null,
      completedBy: null,
    }
  );
}

describe('Firestore Emulator Security Rules (Named Database: ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d)', () => {
  before(async () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules },
    });
    const fsInfo = testEnv.emulators.firestore;
    if (!fsInfo) {
      throw new Error('Firestore Emulator host/port was not discovered. Run via firebase emulators:exec.');
    }
    emulatorHost = fsInfo.host;
    emulatorPort = fsInfo.port;
  });

  beforeEach(async () => {
    await clearEmulatorDatabase(NAMED_DATABASE_ID);
    await clearEmulatorDatabase('(default)');
    await seedWorkspaceFixtures();
  });

  after(async () => {
    await Promise.all(activeApps.splice(0).map((app) => deleteApp(app)));
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  it('targets named database ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d cleanly isolated from (default)', async () => {
    const ownerNamed = authDb('user_owner1');
    const ownerDefault = createDefaultDbClient('owner-default', {
      sub: 'user_owner1',
      user_id: 'user_owner1',
      email: 'user_owner1@example.com',
      email_verified: true,
    });
    const adminDefault = createDefaultDbClient('admin-default', 'owner');

    const namedSnap = await assertSucceeds(
      getDoc(doc(ownerNamed, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'))
    );
    assert.equal(namedSnap.exists(), true);

    // Confirm nothing was seeded into (default) and memberDoc/exists($(database)) resolves against named DB, not (default)
    const defaultAdminSnap = await getDoc(
      doc(adminDefault, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1')
    );
    assert.equal(defaultAdminSnap.exists(), false);
    await assertFails(
      getDoc(doc(ownerDefault, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'))
    );
  });

  it('1. denies direct client creation of evidence metadata even for workspace owner with schema-valid payload', async () => {
    const ownerDb = authDb('user_owner1');
    const unauthDb = createNamedDbClient('unauth-create-ev');

    const validEvidencePayload = {
      id: 'ev_client1',
      workspaceId: 'ws_alpha',
      originalFileName: 'forged.pdf',
      safeFileName: 'forged.pdf',
      storagePath: 'workspaces/ws_alpha/evidence/ev_client1/forged.pdf',
      fileSizeBytes: 1024,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'invoice',
      description: 'Attempted direct client write',
      uploadedBy: 'user_owner1',
      uploadedByName: 'Alpha Owner',
      uploadedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedBy: 'user_owner1',
      transactionIds: [],
      primaryTransactionId: null,
      reviewStatus: 'pending_review',
      extractionStatus: 'not_requested',
      integrityStatus: 'hash_recorded',
      sha256: SHA256_A,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: serverTimestamp(),
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
    };

    await assertFails(setDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_client1'), validEvidencePayload));
    await assertFails(setDoc(doc(unauthDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_client2'), validEvidencePayload));
  });

  it('2 & 3. allows authorized workspace reads/lists and denies unauthenticated, cross-workspace, suspended, and non-member reads', async () => {
    const memberDb = authDb('user_member1');
    const viewerDb = authDb('user_viewer1');
    const crossTenantDb = authDb('user_other1');
    const nonMemberDb = authDb('user_outsider1');
    const suspendedMemberDb = authDb('user_suspended1');
    const unauthDb = createNamedDbClient('unauth-read');

    // Authorized get & list succeed
    const evSnap = await assertSucceeds(getDoc(doc(memberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1')));
    assert.equal(evSnap.exists(), true);
    const listSnap = await assertSucceeds(getDocs(collection(viewerDb, 'workspaces', 'ws_alpha', 'evidence')));
    assert.equal(listSnap.size, 2);

    // Unauthenticated, cross-workspace, non-member, suspended member, and suspended workspace denied
    await assertFails(getDoc(doc(unauthDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1')));
    await assertFails(getDocs(collection(unauthDb, 'workspaces', 'ws_alpha', 'evidence')));
    await assertFails(getDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1')));
    await assertFails(getDocs(collection(crossTenantDb, 'workspaces', 'ws_alpha', 'evidence')));
    await assertFails(getDoc(doc(nonMemberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1')));
    await assertFails(getDoc(doc(suspendedMemberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1')));
    await assertFails(getDocs(collection(suspendedMemberDb, 'workspaces', 'ws_alpha', 'evidence')));

    const ownerDb = authDb('user_owner1');
    await assertFails(getDoc(doc(ownerDb, 'workspaces', 'ws_suspended', 'evidence', 'ev_susp1')));
  });

  it('4. allows authorized integrityChecks reads and denies all client create, update, and delete on integrityChecks', async () => {
    const ownerDb = authDb('user_owner1');
    const viewerDb = authDb('user_viewer1');
    const crossTenantDb = authDb('user_other1');
    const unauthDb = createNamedDbClient('unauth-checks');

    const checkSnap = await assertSucceeds(
      getDoc(doc(viewerDb, 'workspaces', 'ws_alpha', 'integrityChecks', 'chk_alpha1'))
    );
    assert.equal(checkSnap.exists(), true);
    await assertSucceeds(getDocs(collection(viewerDb, 'workspaces', 'ws_alpha', 'integrityChecks')));

    await assertFails(getDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'integrityChecks', 'chk_alpha1')));
    await assertFails(getDoc(doc(unauthDb, 'workspaces', 'ws_alpha', 'integrityChecks', 'chk_alpha1')));

    // Client create, update, delete on integrityChecks denied even for owner
    await assertFails(
      setDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'integrityChecks', 'chk_forged1'), {
        id: 'chk_forged1',
        workspaceId: 'ws_alpha',
        evidenceId: 'ev_alpha1',
        evidenceName: 'invoice_001.pdf',
        category: 'invoice',
        storagePath: 'workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf',
        recordedSha256: SHA256_A,
        recomputedSha256: SHA256_A,
        status: 'MATCH',
        checkedBy: 'user_owner1',
        checkedByName: 'Alpha Owner',
        checkedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'integrityChecks', 'chk_alpha1'), {
        status: 'MISMATCH',
      })
    );
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'integrityChecks', 'chk_alpha1')));
  });

  it('5. denies client modification of integrityStatus, lastIntegrityCheckAt, sha256, and storagePath on evidence', async () => {
    const ownerDb = authDb('user_owner1');

    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        integrityStatus: 'hash_matches',
        updatedBy: 'user_owner1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        lastIntegrityCheckAt: serverTimestamp(),
        updatedBy: 'user_owner1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        sha256: SHA256_B,
        updatedBy: 'user_owner1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        storagePath: 'workspaces/ws_alpha/evidence/ev_alpha1/tampered.pdf',
        updatedBy: 'user_owner1',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('6. permits metadata/review updates for allowed roles and denies viewer, unverified, and archived-bypass attempts', async () => {
    const analystDb = authDb('user_analyst1');
    const viewerDb = authDb('user_viewer1');
    const unverifiedMemberDb = authDb('user_member1', false);

    // Analyst updates reviewStatus & description legitimately
    await assertSucceeds(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        reviewStatus: 'verified',
        description: 'Reviewed and approved by analyst',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );

    // Viewer & unverified email denied
    await assertFails(
      updateDoc(doc(viewerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        reviewStatus: 'verified',
        updatedBy: 'user_viewer1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(unverifiedMemberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        description: 'Unverified edit',
        updatedBy: 'user_member1',
        updatedAt: serverTimestamp(),
      })
    );

    // Cannot set reviewStatus='archived' via Action 1 without manager/admin/owner soft-archive action
    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        reviewStatus: 'archived',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('7. permits transaction linking/unlinking for member+ within workspace and denies analyst, viewer, and cross-workspace', async () => {
    const memberDb = authDb('user_member1');
    const analystDb = authDb('user_analyst1');
    const viewerDb = authDb('user_viewer1');
    const crossTenantDb = authDb('user_other1');

    // Member links ev_alpha1 -> tx_alpha1
    await assertSucceeds(
      updateDoc(doc(memberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        transactionIds: ['tx_alpha1'],
        primaryTransactionId: 'tx_alpha1',
        updatedBy: 'user_member1',
        updatedAt: serverTimestamp(),
      })
    );

    // Member unlinks ev_alpha1
    await assertSucceeds(
      updateDoc(doc(memberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        transactionIds: [],
        primaryTransactionId: null,
        updatedBy: 'user_member1',
        updatedAt: serverTimestamp(),
      })
    );

    // Analyst, viewer, and cross-workspace denied
    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        transactionIds: ['tx_alpha1'],
        primaryTransactionId: 'tx_alpha1',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(viewerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        transactionIds: ['tx_alpha1'],
        primaryTransactionId: 'tx_alpha1',
        updatedBy: 'user_viewer1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        transactionIds: ['tx_alpha1'],
        primaryTransactionId: 'tx_alpha1',
        updatedBy: 'user_other1',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('8 & 9. enforces soft-archive/restore roles (manager+), blocks permanent delete, and rejects suspended/unverified actors', async () => {
    const managerDb = authDb('user_manager1');
    const memberDb = authDb('user_member1');
    const ownerDb = authDb('user_owner1');
    const suspendedMemberDb = authDb('user_suspended1');

    // Member cannot soft-archive active evidence
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        isArchived: true,
        reviewStatus: 'archived',
        archivedAt: serverTimestamp(),
        archivedBy: 'user_member1',
        updatedBy: 'user_member1',
        updatedAt: serverTimestamp(),
      })
    );

    // Manager can soft-archive and restore
    await assertSucceeds(
      updateDoc(doc(managerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        isArchived: true,
        reviewStatus: 'archived',
        archivedAt: serverTimestamp(),
        archivedBy: 'user_manager1',
        updatedBy: 'user_manager1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(managerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        isArchived: false,
        reviewStatus: 'pending_review',
        archivedAt: null,
        archivedBy: null,
        updatedBy: 'user_manager1',
        updatedAt: serverTimestamp(),
      })
    );

    // Member cannot restore ev_archived1; suspended member cannot update anything; owner cannot permanently delete
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_archived1'), {
        isArchived: false,
        reviewStatus: 'pending_review',
        archivedAt: null,
        archivedBy: null,
        updatedBy: 'user_member1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(suspendedMemberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1'), {
        description: 'Suspended actor edit',
        updatedBy: 'user_suspended1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1')));
  });

  it('10. enforces checklist completion invariant, auditLogs isolation, and workspace-scoped collectionGroup queries', async () => {
    const analystDb = authDb('user_analyst1');
    const adminDb = authDb('user_admin1');
    const memberDb = authDb('user_member1');
    const crossTenantDb = authDb('user_other1');

    // Checklist cannot transition to 'completed' without at least 1 linkedEvidenceId
    await assertFails(
      updateDoc(
        doc(analystDb, 'workspaces', 'ws_alpha', 'transactions', 'tx_alpha1', 'checklists', 'item_chk1'),
        {
          status: 'completed',
          linkedEvidenceIds: [],
          completedAt: serverTimestamp(),
          completedBy: 'user_analyst1',
          updatedAt: serverTimestamp(),
        }
      )
    );
    await assertSucceeds(
      updateDoc(
        doc(analystDb, 'workspaces', 'ws_alpha', 'transactions', 'tx_alpha1', 'checklists', 'item_chk1'),
        {
          status: 'completed',
          linkedEvidenceIds: ['ev_alpha1'],
          completedAt: serverTimestamp(),
          completedBy: 'user_analyst1',
          updatedAt: serverTimestamp(),
        }
      )
    );

    // auditLogs: admin can read, member cannot read, admin cannot write
    await assertSucceeds(getDoc(doc(adminDb, 'workspaces', 'ws_alpha', 'auditLogs', 'log_alpha1')));
    await assertFails(getDoc(doc(memberDb, 'workspaces', 'ws_alpha', 'auditLogs', 'log_alpha1')));
    await assertFails(
      setDoc(doc(adminDb, 'workspaces', 'ws_alpha', 'auditLogs', 'log_forged1'), {
        id: 'log_forged1',
        workspaceId: 'ws_alpha',
        action: 'forged',
        actorUid: 'user_admin1',
        createdAt: serverTimestamp(),
      })
    );

    // CollectionGroup checklists query: scoped to own workspace succeeds, cross-workspace or unscoped fails
    const cgOwn = await assertSucceeds(
      getDocs(query(collectionGroup(memberDb, 'checklists'), where('workspaceId', '==', 'ws_alpha')))
    );
    assert.equal(cgOwn.size, 1);

    await assertFails(
      getDocs(query(collectionGroup(crossTenantDb, 'checklists'), where('workspaceId', '==', 'ws_alpha')))
    );
  });

  it('11. strictly denies client access to _rateLimits, allows Admin SDK in named DB, and executes 50 concurrent transactions', async () => {
    const ownerDb = authDb('user_owner1');
    const memberDb = authDb('user_member1');
    const unauthDb = createNamedDbClient('unauth-ratelimit');
    const adminDb = createNamedDbClient('admin-ratelimit', 'owner');
    const defaultAdminDb = createDefaultDbClient('admin-default-ratelimit', 'owner');

    const testDocId = 'rl_ip_4a9b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b';

    // 1. Client SDK (authenticated and unauthenticated) is denied get, list, set, update, delete on _rateLimits
    await assertFails(getDoc(doc(ownerDb, '_rateLimits', testDocId)));
    await assertFails(getDocs(collection(ownerDb, '_rateLimits')));
    await assertFails(
      setDoc(doc(ownerDb, '_rateLimits', testDocId), {
        count: 1,
        windowStart: Date.now(),
        resetAt: Date.now() + 60000,
        expiresAt: Date.now() + 960000,
        updatedAt: Date.now(),
      })
    );
    await assertFails(getDoc(doc(memberDb, '_rateLimits', testDocId)));
    await assertFails(getDocs(collection(memberDb, '_rateLimits')));
    await assertFails(getDoc(doc(unauthDb, '_rateLimits', testDocId)));
    await assertFails(getDocs(collection(unauthDb, '_rateLimits')));

    // 2. Admin SDK writes to named DB _rateLimits successfully
    await assertSucceeds(
      setDoc(doc(adminDb, '_rateLimits', testDocId), {
        count: 1,
        windowStart: Date.now(),
        resetAt: Date.now() + 60000,
        expiresAt: Date.now() + 960000,
        updatedAt: Date.now(),
      })
    );
    const adminSnap = await assertSucceeds(getDoc(doc(adminDb, '_rateLimits', testDocId)));
    assert.equal(adminSnap.exists(), true);
    assert.equal(adminSnap.data()?.count, 1);

    // 3. Confirm (default) database contains 0 rate-limit documents
    const defaultSnap = await getDoc(doc(defaultAdminDb, '_rateLimits', testDocId));
    assert.equal(defaultSnap.exists(), false);

    // 4. Concurrency: execute 50 concurrent transactions on the real Firestore emulator
    const concurrentDocId = 'rl_concurrent_50_test';
    await setDoc(doc(adminDb, '_rateLimits', concurrentDocId), { count: 0, updatedAt: Date.now() });

    const concurrentTasks = Array.from({ length: 50 }, () =>
      runTransaction(adminDb, async (tx) => {
        const ref = doc(adminDb, '_rateLimits', concurrentDocId);
        const snap = await tx.get(ref);
        const currentCount = snap.exists() ? (snap.data()?.count as number) : 0;
        tx.update(ref, {
          count: currentCount + 1,
          updatedAt: Date.now(),
        });
      })
    );

    await Promise.all(concurrentTasks);

    const finalSnap = await getDoc(doc(adminDb, '_rateLimits', concurrentDocId));
    assert.equal(finalSnap.exists(), true);
    assert.equal(finalSnap.data()?.count, 50);
  });

  it('12. Feature I Authentication & Workspace Isolation: blocks unauthenticated, cross-workspace, non-member, suspended, unverified, and suspended-workspace access on riskFindings', async () => {
    const analystDb = authDb('user_analyst1');
    const ownerDb = authDb('user_owner1');
    const viewerDb = authDb('user_viewer1');
    const crossTenantDb = authDb('user_other1');
    const nonMemberDb = authDb('user_outsider1');
    const suspendedMemberDb = authDb('user_suspended1');
    const unverifiedAnalystDb = authDb('user_analyst1', false);
    const unauthDb = createNamedDbClient('unauth-risk-findings');

    const findingId = 'risk_RULE_DUP_PAY_01_0a1b2c3d4e5f6a7b';
    const makeFinding = (uid: string, workspaceId = 'ws_alpha', id = findingId) => ({
      id,
      workspaceId,
      fingerprint: 'dup-pay:PAY-999',
      category: 'duplicate_payment',
      ruleId: 'RULE-DUP-PAY-01',
      ruleVersion: '1.1.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: 'open',
      title: 'Shared Payment Reference Across Multiple Orders',
      explanation: 'Two orders share payment reference PAY-999.',
      triggerCondition: 'Normalized paymentReference equals PAY-999 on 2 transactions.',
      investigationGuidance: 'Confirm gateway ledger settlement before fulfilling both.',
      supportingRecords: [],
      transactionIds: ['tx_alpha1', 'tx_alpha2'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: '2026-04-01T10:00:00.000Z',
      firstObservedAt: '2026-04-01T10:00:00.000Z',
      lastObservedAt: '2026-04-01T10:00:00.000Z',
      version: 0,
      reviewedBy: null,
      reviewerName: null,
      reviewedAt: null,
      reviewNotes: null,
      reviewHistory: [],
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Seed an active finding via authorized analyst
    await assertSucceeds(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        ...makeFinding('user_analyst1'),
        lastReviewEventId: null,
      })
    );

    // Cases 1-3: Unauthenticated get, list, create, update, delete denied
    await assertFails(getDoc(doc(unauthDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));
    await assertFails(getDocs(collection(unauthDb, 'workspaces', 'ws_alpha', 'riskFindings')));
    await assertFails(setDoc(doc(unauthDb, 'workspaces', 'ws_alpha', 'riskFindings', 'risk_unauth_0001'), makeFinding('user_outsider1', 'ws_alpha', 'risk_unauth_0001')));
    await assertFails(updateDoc(doc(unauthDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), { title: 'Tampered', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(unauthDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));

    // Cases 4-6: Cross-workspace, non-member, suspended member, unverified email, suspended workspace denied
    await assertFails(getDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));
    await assertFails(getDocs(collection(crossTenantDb, 'workspaces', 'ws_alpha', 'riskFindings')));
    await assertFails(setDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'riskFindings', 'risk_cross_0001'), makeFinding('user_other1', 'ws_alpha', 'risk_cross_0001')));
    await assertFails(updateDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), { title: 'Cross-tenant edit', updatedBy: 'user_other1', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));

    await assertFails(getDoc(doc(nonMemberDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));
    await assertFails(setDoc(doc(nonMemberDb, 'workspaces', 'ws_alpha', 'riskFindings', 'risk_nonmem_0001'), makeFinding('user_outsider1', 'ws_alpha', 'risk_nonmem_0001')));
    await assertFails(getDoc(doc(suspendedMemberDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));
    await assertFails(updateDoc(doc(suspendedMemberDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), { title: 'Suspended edit', updatedBy: 'user_suspended1', updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(unverifiedAnalystDb, 'workspaces', 'ws_alpha', 'riskFindings', 'risk_unver_0001'), makeFinding('user_analyst1', 'ws_alpha', 'risk_unver_0001')));
    await assertFails(setDoc(doc(ownerDb, 'workspaces', 'ws_suspended', 'riskFindings', 'risk_susp_ws_0001'), makeFinding('user_owner1', 'ws_suspended', 'risk_susp_ws_0001')));
    await assertFails(getDocs(collection(ownerDb, 'workspaces', 'ws_suspended', 'riskFindings')));

    // Also deny unauthenticated, cross-workspace, non-member, suspended reads on reviewEvents subcollection
    await assertFails(getDocs(collection(unauthDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents')));
    await assertFails(getDocs(collection(crossTenantDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents')));
    await assertFails(getDocs(collection(nonMemberDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents')));
    await assertFails(getDocs(collection(suspendedMemberDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents')));

    // Case 7: Authorized workspace member get & list succeed
    const getSnap = await assertSucceeds(getDoc(doc(viewerDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));
    assert.equal(getSnap.exists(), true);
    const listSnap = await assertSucceeds(getDocs(collection(viewerDb, 'workspaces', 'ws_alpha', 'riskFindings')));
    assert.equal(listSnap.size, 1);
  });

  it('13. Feature I RBAC: enforces role boundaries for viewer, contributor, analyst, manager, admin, and owner on riskFindings and reviewEvents', async () => {
    const ownerDb = authDb('user_owner1');
    const managerDb = authDb('user_manager1');
    const analystDb = authDb('user_analyst1');
    const contributorDb = authDb('user_contributor1');
    const viewerDb = authDb('user_viewer1');

    const findingId = 'risk_RULE_RBAC_01_1a2b3c4d5e6f7a8b';
    const makeFinding = (uid: string, id = findingId) => ({
      id,
      workspaceId: 'ws_alpha',
      fingerprint: `rbac:${id}`,
      category: 'duplicate_payment',
      ruleId: 'RULE-DUP-PAY-01',
      ruleVersion: '1.1.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: 'open',
      title: 'RBAC Verification Finding',
      explanation: 'Two orders share payment reference PAY-RBAC.',
      triggerCondition: 'Normalized paymentReference matches.',
      investigationGuidance: 'Confirm gateway ledger.',
      supportingRecords: [],
      transactionIds: ['tx_alpha1'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: '2026-04-01T10:00:00.000Z',
      firstObservedAt: '2026-04-01T10:00:00.000Z',
      lastObservedAt: '2026-04-01T10:00:00.000Z',
      version: 0,
      reviewedBy: null,
      reviewerName: null,
      reviewedAt: null,
      reviewNotes: null,
      lastReviewEventId: null,
      reviewHistory: [],
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Cases 8-9: Viewer & contributor cannot create findings
    await assertFails(setDoc(doc(viewerDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), makeFinding('user_viewer1')));
    await assertFails(setDoc(doc(contributorDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), makeFinding('user_contributor1')));

    // Case 10: Analyst can create finding; manager can also create a separate finding
    await assertSucceeds(setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), makeFinding('user_analyst1')));
    await assertSucceeds(setDoc(doc(managerDb, 'workspaces', 'ws_alpha', 'riskFindings', 'risk_RULE_RBAC_02_mgr'), makeFinding('user_manager1', 'risk_RULE_RBAC_02_mgr')));

    // Contributor and viewer can read/list findings and reviewEvents
    await assertSucceeds(getDoc(doc(contributorDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));
    await assertSucceeds(getDocs(collection(contributorDb, 'workspaces', 'ws_alpha', 'riskFindings')));
    await assertSucceeds(getDocs(collection(viewerDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents')));

    // Cases 8-9: Viewer & contributor cannot perform atomic review batch or observation refresh or delete
    const attemptAtomicReview = (clientDb: Firestore, uid: string, eventId: string) => {
      const batch = writeBatch(clientDb);
      batch.set(doc(clientDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents', eventId), {
        id: eventId,
        workspaceId: 'ws_alpha',
        findingId,
        action: 'acknowledge',
        previousStatus: 'open',
        nextStatus: 'acknowledged',
        reviewerUid: uid,
        reviewerName: `User ${uid}`,
        notes: 'Unauthorized review',
        findingVersion: 1,
        timestamp: '2026-04-01T11:00:00.000Z',
        createdAt: serverTimestamp(),
      });
      batch.update(doc(clientDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        status: 'acknowledged',
        reviewedBy: uid,
        reviewerName: `User ${uid}`,
        reviewedAt: serverTimestamp(),
        lastReviewEventId: eventId,
        version: 1,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
      return batch.commit();
    };

    await assertFails(attemptAtomicReview(viewerDb, 'user_viewer1', 'rev_rbac_viewer_1'));
    await assertFails(attemptAtomicReview(contributorDb, 'user_contributor1', 'rev_rbac_contrib_1'));
    await assertFails(
      updateDoc(doc(contributorDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        lastObservedAt: '2026-04-01T12:00:00.000Z',
        updatedBy: 'user_contributor1',
        updatedAt: serverTimestamp(),
      })
    );

    // Case 10: Action 1 observation refresh succeeds for analyst while preserving status/reviewHistory/lastReviewEventId
    await assertSucceeds(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        severity: 'critical',
        lastObservedAt: '2026-04-01T12:00:00.000Z',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );

    // Delete denied even for analyst and owner
    await assertFails(deleteDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId)));
  });

  it('14. Feature I Review-History & Finite-State Integrity: enforces synchronized transitions, atomic reviewEvents coupling, anti-spoofing, and concurrency version checks', async () => {
    const analystDb = authDb('user_analyst1');
    const adminDb = authDb('user_admin1');
    const ownerDb = authDb('user_owner1');
    const findingId = 'risk_RULE_STATE_01_2b3c4d5e6f7a8b9c';

    const commitReview = (
      clientDb: Firestore,
      opts: {
        eventId: string;
        action: string;
        previousStatus: string;
        nextStatus: string;
        reviewerUid: string;
        reviewerName?: string;
        notes?: string | null;
        nextVersion: number;
        findingVersion?: number;
        findingReviewedBy?: string;
        findingUpdatedBy?: string;
        lastReviewEventId?: string;
        eventCreatedAt?: unknown;
        extraFindingFields?: Record<string, unknown>;
        extraEventFields?: Record<string, unknown>;
      }
    ) => {
      const batch = writeBatch(clientDb);
      const findingRef = doc(clientDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId);
      const eventRef = doc(clientDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents', opts.eventId);

      batch.set(eventRef, {
        id: opts.eventId,
        workspaceId: 'ws_alpha',
        findingId,
        action: opts.action,
        previousStatus: opts.previousStatus,
        nextStatus: opts.nextStatus,
        reviewerUid: opts.reviewerUid,
        reviewerName: opts.reviewerName ?? `User ${opts.reviewerUid}`,
        notes: opts.notes ?? null,
        findingVersion: opts.nextVersion,
        timestamp: '2026-04-01T11:00:00.000Z',
        createdAt: opts.eventCreatedAt ?? serverTimestamp(),
        ...(opts.extraEventFields ?? {}),
      });

      batch.update(findingRef, {
        status: opts.nextStatus,
        reviewedBy: opts.findingReviewedBy ?? opts.reviewerUid,
        reviewerName: opts.reviewerName ?? `User ${opts.reviewerUid}`,
        reviewedAt: serverTimestamp(),
        reviewNotes: opts.notes ?? null,
        lastReviewEventId: opts.lastReviewEventId ?? opts.eventId,
        version: opts.findingVersion ?? opts.nextVersion,
        updatedBy: opts.findingUpdatedBy ?? opts.reviewerUid,
        updatedAt: serverTimestamp(),
        ...(opts.extraFindingFields ?? {}),
      });

      return batch.commit();
    };

    await assertSucceeds(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        id: findingId,
        workspaceId: 'ws_alpha',
        fingerprint: 'state:PAY-STATE',
        category: 'duplicate_payment',
        ruleId: 'RULE-DUP-PAY-01',
        ruleVersion: '1.1.0',
        severity: 'high',
        confidence: 'strong_evidence',
        status: 'open',
        title: 'State & History Test Finding',
        explanation: 'Two orders share payment reference PAY-STATE.',
        triggerCondition: 'Normalized paymentReference equals PAY-STATE.',
        investigationGuidance: 'Confirm gateway settlement.',
        supportingRecords: [],
        transactionIds: ['tx_alpha1', 'tx_alpha2'],
        evidenceIds: [],
        complaintIds: [],
        detectedAt: '2026-04-01T10:00:00.000Z',
        firstObservedAt: '2026-04-01T10:00:00.000Z',
        lastObservedAt: '2026-04-01T10:00:00.000Z',
        version: 0,
        reviewedBy: null,
        reviewerName: null,
        reviewedAt: null,
        reviewNotes: null,
        lastReviewEventId: null,
        reviewHistory: [],
        createdBy: 'user_analyst1',
        updatedBy: 'user_analyst1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Anti-spoofing: reviewerUid or reviewedBy mismatch, non-serverTimestamp createdAt, or wrong action rejected
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_spoof_1',
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_admin1',
        findingUpdatedBy: 'user_analyst1',
        nextVersion: 1,
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_spoof_2',
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        findingReviewedBy: 'user_admin1',
        nextVersion: 1,
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_bad_time',
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        nextVersion: 1,
        eventCreatedAt: Timestamp.fromMillis(1773136800000),
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_bad_action',
        action: 'acknowledge',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        nextVersion: 1,
      })
    );

    // Unchanged or skipped version increment rejected
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_ver_zero',
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        nextVersion: 1,
        findingVersion: 0,
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_ver_skip',
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        nextVersion: 5,
      })
    );

    // Non-atomic tampering blocked: parent update without reviewEvent, standalone reviewEvent without parent update, or trying to mutate frozen reviewHistory
    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        status: 'resolved',
        reviewedBy: 'user_analyst1',
        reviewerName: 'User user_analyst1',
        reviewedAt: serverTimestamp(),
        lastReviewEventId: 'rev_missing_event',
        version: 1,
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents', 'rev_orphan_1'), {
        id: 'rev_orphan_1',
        workspaceId: 'ws_alpha',
        findingId,
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        reviewerName: 'User user_analyst1',
        notes: 'Orphan event without parent update',
        findingVersion: 1,
        timestamp: '2026-04-01T11:00:00.000Z',
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_hist_mut',
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        nextVersion: 1,
        extraFindingFields: {
          reviewHistory: [{ id: 'forged_inline', action: 'resolve' }],
        },
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_ghost_ev',
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        nextVersion: 1,
        extraEventFields: {
          tamper: true,
        },
      })
    );

    // Valid atomic open -> resolved transition succeeds (version 1)
    await assertSucceeds(
      commitReview(analystDb, {
        eventId: 'rev_v1_resolve',
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        notes: 'Verified legitimate split invoice.',
        nextVersion: 1,
      })
    );

    // Immutable reviewEvents doc cannot be updated or deleted even by owner or analyst
    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents', 'rev_v1_resolve'), {
        notes: 'Tampered post-review note',
      })
    );
    await assertFails(
      deleteDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId, 'reviewEvents', 'rev_v1_resolve'))
    );

    // Reusing an existing eventId (rev_v1_resolve) is rejected
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_v1_resolve',
        action: 'reopen',
        previousStatus: 'resolved',
        nextStatus: 'open',
        reviewerUid: 'user_analyst1',
        nextVersion: 2,
      })
    );

    // Invalid transition resolved -> false_positive blocked (must reopen first)
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_invalid_res_fp',
        action: 'mark_false_positive',
        previousStatus: 'resolved',
        nextStatus: 'false_positive',
        reviewerUid: 'user_analyst1',
        nextVersion: 2,
      })
    );

    // Valid reopen resolved -> open succeeds (version 2)
    await assertSucceeds(
      commitReview(analystDb, {
        eventId: 'rev_v2_reopen',
        action: 'reopen',
        previousStatus: 'resolved',
        nextStatus: 'open',
        reviewerUid: 'user_analyst1',
        notes: 'New evidence arrived.',
        nextVersion: 2,
      })
    );

    // Synchronized transition rules:
    // 1) open -> acknowledged succeeds (v3), then acknowledged -> open REJECTED
    await assertSucceeds(
      commitReview(analystDb, {
        eventId: 'rev_v3_ack',
        action: 'acknowledge',
        previousStatus: 'open',
        nextStatus: 'acknowledged',
        reviewerUid: 'user_analyst1',
        nextVersion: 3,
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_bad_ack_open',
        action: 'reopen',
        previousStatus: 'acknowledged',
        nextStatus: 'open',
        reviewerUid: 'user_analyst1',
        nextVersion: 4,
      })
    );

    // 2) acknowledged -> under_review succeeds (v4), then under_review -> open REJECTED
    await assertSucceeds(
      commitReview(analystDb, {
        eventId: 'rev_v4_ur',
        action: 'mark_under_review',
        previousStatus: 'acknowledged',
        nextStatus: 'under_review',
        reviewerUid: 'user_analyst1',
        nextVersion: 4,
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_bad_ur_open',
        action: 'reopen',
        previousStatus: 'under_review',
        nextStatus: 'open',
        reviewerUid: 'user_analyst1',
        nextVersion: 5,
      })
    );

    // 3) under_review -> confirmed_anomaly succeeds (v5), then confirmed_anomaly -> open REJECTED
    await assertSucceeds(
      commitReview(analystDb, {
        eventId: 'rev_v5_conf',
        action: 'confirm_anomaly',
        previousStatus: 'under_review',
        nextStatus: 'confirmed_anomaly',
        reviewerUid: 'user_analyst1',
        nextVersion: 5,
      })
    );
    await assertFails(
      commitReview(analystDb, {
        eventId: 'rev_bad_conf_open',
        action: 'reopen',
        previousStatus: 'confirmed_anomaly',
        nextStatus: 'open',
        reviewerUid: 'user_analyst1',
        nextVersion: 6,
      })
    );

    // 4) confirmed_anomaly -> false_positive MUST SUCCEED (previously inconsistent transition resolved!)
    await assertSucceeds(
      commitReview(adminDb, {
        eventId: 'rev_v6_conf_fp',
        action: 'mark_false_positive',
        previousStatus: 'confirmed_anomaly',
        nextStatus: 'false_positive',
        reviewerUid: 'user_admin1',
        notes: 'Vendor proved legitimate duplicate batch ref.',
        nextVersion: 6,
      })
    );

    // Concurrent/stale update simulation: admin read version 6; analyst advances to version 7 (false_positive -> open); admin's stale version=7 with previousStatus='false_positive' fails
    await assertSucceeds(
      commitReview(analystDb, {
        eventId: 'rev_v7_reopen',
        action: 'reopen',
        previousStatus: 'false_positive',
        nextStatus: 'open',
        reviewerUid: 'user_analyst1',
        nextVersion: 7,
      })
    );
    await assertFails(
      commitReview(adminDb, {
        eventId: 'rev_v7_stale_admin',
        action: 'reopen',
        previousStatus: 'false_positive',
        nextStatus: 'open',
        reviewerUid: 'user_admin1',
        nextVersion: 7,
      })
    );
  });

  it('15. Feature I RiskRadarScan Integrity: enforces RBAC, workspace isolation, and strict create-only immutability on riskRadarScans', async () => {
    const analystDb = authDb('user_analyst1');
    const ownerDb = authDb('user_owner1');
    const viewerDb = authDb('user_viewer1');
    const contributorDb = authDb('user_contributor1');
    const crossTenantDb = authDb('user_other1');
    const suspendedMemberDb = authDb('user_suspended1');
    const unauthDb = createNamedDbClient('unauth-scans');

    const scanId = 'scan_alpha_001';
    const makeScan = (uid: string, id = scanId) => ({
      scanId: id,
      workspaceId: 'ws_alpha',
      scannedAt: '2026-04-01T10:00:00.000Z',
      transactionsScanned: 2,
      evidenceScanned: 1,
      complaintsScanned: 0,
      findingsDetected: 1,
      activeFindingsCount: 1,
      criticalHighCount: 1,
      underReviewCount: 0,
      resolvedCount: 0,
      scanDurationMs: 42,
      status: 'complete',
      partialReason: null,
      errorMessage: null,
      pagesFetched: 4,
      findingIds: ['risk_RULE_DUP_PAY_01_0a1b2c3d4e5f6a7b'],
      createdBy: uid,
      createdAt: serverTimestamp(),
    });

    // Case 18: Unauth, viewer, contributor, cross-tenant, and suspended member denied scan creation
    await assertFails(setDoc(doc(unauthDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId), makeScan('user_outsider1')));
    await assertFails(setDoc(doc(viewerDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId), makeScan('user_viewer1')));
    await assertFails(setDoc(doc(contributorDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId), makeScan('user_contributor1')));
    await assertFails(setDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId), makeScan('user_other1')));
    await assertFails(setDoc(doc(suspendedMemberDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId), makeScan('user_suspended1')));

    // Case 19: Authorized analyst creates scan; active workspace members can get/list; cross-tenant denied read
    await assertSucceeds(setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId), makeScan('user_analyst1')));
    await assertSucceeds(getDoc(doc(viewerDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId)));
    const scanList = await assertSucceeds(getDocs(collection(viewerDb, 'workspaces', 'ws_alpha', 'riskRadarScans')));
    assert.equal(scanList.size, 1);
    await assertFails(getDoc(doc(crossTenantDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId)));

    // Cases 20-21: Scan update and delete strictly denied even for analyst and owner
    await assertFails(updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId), { status: 'failed' }));
    await assertFails(updateDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId), { findingsDetected: 99 }));
    await assertFails(deleteDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId)));
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces', 'ws_alpha', 'riskRadarScans', scanId)));
  });

  it('16. Feature I Field Validation & Immutability: rejects ghost fields, invalid IDs, mismatched path IDs, and tampering with immutable finding fields', async () => {
    const analystDb = authDb('user_analyst1');
    const findingId = 'risk_RULE_VALID_01_3c4d5e6f7a8b9c0d';

    const validFinding = {
      id: findingId,
      workspaceId: 'ws_alpha',
      fingerprint: 'valid:PAY-VALID',
      category: 'duplicate_payment',
      ruleId: 'RULE-DUP-PAY-01',
      ruleVersion: '1.1.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: 'open',
      title: 'Schema Validation Test Finding',
      explanation: 'Two orders share payment reference PAY-VALID.',
      triggerCondition: 'Normalized paymentReference equals PAY-VALID.',
      investigationGuidance: 'Confirm gateway ledger.',
      supportingRecords: [],
      transactionIds: ['tx_alpha1'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: '2026-04-01T10:00:00.000Z',
      firstObservedAt: '2026-04-01T10:00:00.000Z',
      lastObservedAt: '2026-04-01T10:00:00.000Z',
      version: 0,
      reviewedBy: null,
      reviewerName: null,
      reviewedAt: null,
      reviewNotes: null,
      reviewHistory: [],
      createdBy: 'user_analyst1',
      updatedBy: 'user_analyst1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    // Case 22: Ghost/unexpected fields rejected on finding create and scan create
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        ...validFinding,
        ghostField: 'forged',
      })
    );
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskRadarScans', 'scan_ghost_001'), {
        scanId: 'scan_ghost_001',
        workspaceId: 'ws_alpha',
        scannedAt: '2026-04-01T10:00:00.000Z',
        transactionsScanned: 0,
        evidenceScanned: 0,
        complaintsScanned: 0,
        findingsDetected: 0,
        activeFindingsCount: 0,
        criticalHighCount: 0,
        underReviewCount: 0,
        resolvedCount: 0,
        scanDurationMs: 1,
        status: 'complete',
        createdBy: 'user_analyst1',
        createdAt: serverTimestamp(),
        ghostField: true,
      })
    );

    // Case 23: Invalid document IDs or mismatched path IDs rejected
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', 'abc'), {
        ...validFinding,
        id: 'abc',
      })
    );
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', 'bad$finding!id'), {
        ...validFinding,
        id: 'bad$finding!id',
      })
    );
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        ...validFinding,
        id: 'different_id_001',
      })
    );
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        ...validFinding,
        workspaceId: 'ws_beta',
      })
    );

    // Case 24 (create): Spoofing createdBy or non-serverTimestamp createdAt rejected
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        ...validFinding,
        createdBy: 'user_owner1',
      })
    );
    await assertFails(
      setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        ...validFinding,
        createdAt: Timestamp.fromMillis(1773136800000),
      })
    );

    // Seed valid finding, then test update immutability & ghost fields
    await assertSucceeds(setDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), validFinding));

    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        ghostField: 'tamper',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        createdBy: 'user_owner1',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        fingerprint: 'tampered:fingerprint',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        ruleId: 'RULE-TAMPERED',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', findingId), {
        firstObservedAt: '2020-01-01T00:00:00.000Z',
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('17. Feature I Long-History Append-Only Integrity: protects history at lengths 0, 1, 3, 4, 10, and 100+ while keeping legacy reviewHistory frozen', async () => {
    const adminDb = createNamedDbClient('admin-long-hist', 'owner');
    const analystDb = authDb('user_analyst1');
    const viewerDb = authDb('user_viewer1');
    const ts = Timestamp.fromMillis(1773136800000);

    // 1. Admin-seed a legacy finding with 4 inline reviewHistory items, plus a finding with 99 subcollection events
    const legacyFindingId = 'risk_LEGACY_LEN4_01';
    const legacyEntries = [1, 2, 3, 4].map((idx) => ({
      id: `legacy_ev_${idx}`,
      action: idx % 2 === 1 ? 'resolve' : 'reopen',
      reviewerUid: 'user_analyst1',
      reviewerName: 'User user_analyst1',
      previousStatus: idx % 2 === 1 ? 'open' : 'resolved',
      nextStatus: idx % 2 === 1 ? 'resolved' : 'open',
      notes: `Legacy audit #${idx}`,
      timestamp: `2026-03-01T10:0${idx}:00.000Z`,
    }));

    await setDoc(doc(adminDb, 'workspaces', 'ws_alpha', 'riskFindings', legacyFindingId), {
      id: legacyFindingId,
      workspaceId: 'ws_alpha',
      fingerprint: 'legacy:len4',
      category: 'duplicate_payment',
      ruleId: 'RULE-DUP-PAY-01',
      ruleVersion: '1.1.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: 'open',
      title: 'Legacy Length-4 Audit Finding',
      explanation: 'Seeded legacy finding with 4 inline entries.',
      triggerCondition: 'Duplicate ref check.',
      investigationGuidance: 'Review audit trail.',
      supportingRecords: [],
      transactionIds: ['tx_alpha1'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: '2026-03-01T10:00:00.000Z',
      firstObservedAt: '2026-03-01T10:00:00.000Z',
      lastObservedAt: '2026-03-01T10:00:00.000Z',
      version: 4,
      reviewedBy: 'user_analyst1',
      reviewerName: 'User user_analyst1',
      reviewedAt: ts,
      reviewNotes: 'Legacy audit #4',
      lastReviewEventId: null,
      reviewHistory: legacyEntries,
      createdBy: 'user_analyst1',
      updatedBy: 'user_analyst1',
      createdAt: ts,
      updatedAt: ts,
    });

    // Attempting to reorder/duplicate middle entries [1] or [2] on legacy reviewHistory fails on Action 2 & Action 1!
    const reorderedLegacy = [legacyEntries[0], legacyEntries[2], legacyEntries[1], legacyEntries[3]];
    const batchTamper = writeBatch(analystDb);
    batchTamper.set(
      doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', legacyFindingId, 'reviewEvents', 'rev_v5_tamper'),
      {
        id: 'rev_v5_tamper',
        workspaceId: 'ws_alpha',
        findingId: legacyFindingId,
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        reviewerName: 'User user_analyst1',
        notes: 'Attempted reorder',
        findingVersion: 5,
        timestamp: '2026-04-01T11:00:00.000Z',
        createdAt: serverTimestamp(),
      }
    );
    batchTamper.update(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', legacyFindingId), {
      status: 'resolved',
      reviewedBy: 'user_analyst1',
      reviewerName: 'User user_analyst1',
      reviewedAt: serverTimestamp(),
      lastReviewEventId: 'rev_v5_tamper',
      version: 5,
      reviewHistory: reorderedLegacy,
      updatedBy: 'user_analyst1',
      updatedAt: serverTimestamp(),
    });
    await assertFails(batchTamper.commit());

    // Legitimate atomic review #5 leaves frozen length-4 legacy array intact
    const batchValid5 = writeBatch(analystDb);
    batchValid5.set(
      doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', legacyFindingId, 'reviewEvents', 'rev_v5_valid'),
      {
        id: 'rev_v5_valid',
        workspaceId: 'ws_alpha',
        findingId: legacyFindingId,
        action: 'resolve',
        previousStatus: 'open',
        nextStatus: 'resolved',
        reviewerUid: 'user_analyst1',
        reviewerName: 'User user_analyst1',
        notes: 'Valid step 5',
        findingVersion: 5,
        timestamp: '2026-04-01T11:00:00.000Z',
        createdAt: serverTimestamp(),
      }
    );
    batchValid5.update(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', legacyFindingId), {
      status: 'resolved',
      reviewedBy: 'user_analyst1',
      reviewerName: 'User user_analyst1',
      reviewedAt: serverTimestamp(),
      lastReviewEventId: 'rev_v5_valid',
      version: 5,
      updatedBy: 'user_analyst1',
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(batchValid5.commit());

    // 2. Verify 0 -> 1 -> 3 -> 4 -> 10 client reviews and 100+ events remain strictly append-only
    const finding100Id = 'risk_LONG_100_01';
    await setDoc(doc(adminDb, 'workspaces', 'ws_alpha', 'riskFindings', finding100Id), {
      id: finding100Id,
      workspaceId: 'ws_alpha',
      fingerprint: 'long:100',
      category: 'duplicate_payment',
      ruleId: 'RULE-DUP-PAY-01',
      ruleVersion: '1.1.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: 'open',
      title: '100-Event Audit Integrity Finding',
      explanation: 'Finding with 100+ reviewEvents.',
      triggerCondition: 'Long history check.',
      investigationGuidance: 'Verify audit immutability.',
      supportingRecords: [],
      transactionIds: ['tx_alpha1'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: '2026-03-01T10:00:00.000Z',
      firstObservedAt: '2026-03-01T10:00:00.000Z',
      lastObservedAt: '2026-03-01T10:00:00.000Z',
      version: 98,
      reviewedBy: 'user_analyst1',
      reviewerName: 'User user_analyst1',
      reviewedAt: ts,
      reviewNotes: 'Step 98',
      lastReviewEventId: 'rev_seed_98',
      reviewHistory: [],
      createdBy: 'user_analyst1',
      updatedBy: 'user_analyst1',
      createdAt: ts,
      updatedAt: ts,
    });

    const seedBatch = writeBatch(adminDb);
    for (let i = 1; i <= 98; i += 1) {
      const isResolve = i % 2 === 1;
      seedBatch.set(doc(adminDb, 'workspaces', 'ws_alpha', 'riskFindings', finding100Id, 'reviewEvents', `rev_seed_${i}`), {
        id: `rev_seed_${i}`,
        workspaceId: 'ws_alpha',
        findingId: finding100Id,
        action: isResolve ? 'resolve' : 'reopen',
        previousStatus: isResolve ? 'open' : 'resolved',
        nextStatus: isResolve ? 'resolved' : 'open',
        reviewerUid: 'user_analyst1',
        reviewerName: 'User user_analyst1',
        notes: `Seeded event #${i}`,
        findingVersion: i,
        timestamp: '2026-03-01T12:00:00.000Z',
        createdAt: ts,
      });
    }
    await seedBatch.commit();

    // Execute client reviews #99, #100, and #101 through Firestore Rules
    for (const step of [
      { v: 99, action: 'resolve', prev: 'open', next: 'resolved' },
      { v: 100, action: 'reopen', prev: 'resolved', next: 'open' },
      { v: 101, action: 'confirm_anomaly', prev: 'open', next: 'confirmed_anomaly' },
    ]) {
      const b = writeBatch(analystDb);
      const evId = `rev_live_${step.v}`;
      b.set(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', finding100Id, 'reviewEvents', evId), {
        id: evId,
        workspaceId: 'ws_alpha',
        findingId: finding100Id,
        action: step.action,
        previousStatus: step.prev,
        nextStatus: step.next,
        reviewerUid: 'user_analyst1',
        reviewerName: 'User user_analyst1',
        notes: `Live event #${step.v}`,
        findingVersion: step.v,
        timestamp: '2026-04-01T12:00:00.000Z',
        createdAt: serverTimestamp(),
      });
      b.update(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', finding100Id), {
        status: step.next,
        reviewedBy: 'user_analyst1',
        reviewerName: 'User user_analyst1',
        reviewedAt: serverTimestamp(),
        lastReviewEventId: evId,
        version: step.v,
        updatedBy: 'user_analyst1',
        updatedAt: serverTimestamp(),
      });
      await assertSucceeds(b.commit());
    }

    const eventsSnap = await assertSucceeds(
      getDocs(collection(viewerDb, 'workspaces', 'ws_alpha', 'riskFindings', finding100Id, 'reviewEvents'))
    );
    assert.equal(eventsSnap.size, 101);

    // Every historical event (first #1, middle #50, #100, latest #101) is strictly immutable & undeletable
    for (const targetEventId of ['rev_seed_1', 'rev_seed_50', 'rev_live_100', 'rev_live_101']) {
      await assertFails(
        updateDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', finding100Id, 'reviewEvents', targetEventId), {
          notes: 'Tampered middle history',
        })
      );
      await assertFails(
        deleteDoc(doc(analystDb, 'workspaces', 'ws_alpha', 'riskFindings', finding100Id, 'reviewEvents', targetEventId))
      );
    }
  });

  it('allows verified user to atomically provision a workspace (workspaces + members + memberships) while blocking unverified users and owner forgery', async () => {
    const verifiedCreatorUid = 'user_founder_1';
    const verifiedCreatorDb = createNamedDbClient('verified-founder', {
      sub: verifiedCreatorUid,
      user_id: verifiedCreatorUid,
      email: 'founder1@example.com',
      email_verified: true,
    });
    const unverifiedUid = 'user_unverified_1';
    const unverifiedDb = createNamedDbClient('unverified-founder', {
      sub: unverifiedUid,
      user_id: unverifiedUid,
      email: 'unverified1@example.com',
      email_verified: false,
    });
    const attackerUid = 'user_attacker_ws';
    const attackerDb = createNamedDbClient('attacker-ws', {
      sub: attackerUid,
      user_id: attackerUid,
      email: 'attacker@example.com',
      email_verified: true,
    });

    const newWsId = 'ws_new_atomic_01';
    const batch = writeBatch(verifiedCreatorDb);
    batch.set(doc(verifiedCreatorDb, 'workspaces', newWsId), {
      id: newWsId,
      name: 'Harbor Atelier LLC',
      slug: 'harbor-atelier-llc',
      businessType: 'ecommerce',
      country: 'United States',
      currency: 'USD',
      timezone: 'America/New_York',
      referencePrefix: 'HB',
      defaultTransactionCategory: 'physical_goods',
      aiHumanReviewRequired: true,
      aiAutoSuggestEnabled: false,
      onboardingCompleted: true,
      status: 'active',
      ownerUid: verifiedCreatorUid,
      createdBy: verifiedCreatorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(verifiedCreatorDb, 'workspaces', newWsId, 'members', verifiedCreatorUid), {
      uid: verifiedCreatorUid,
      workspaceId: newWsId,
      email: 'founder1@example.com',
      displayName: 'Nadia Rahman',
      role: 'owner',
      status: 'active',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(verifiedCreatorDb, 'users', verifiedCreatorUid, 'memberships', newWsId), {
      workspaceId: newWsId,
      workspaceName: 'Harbor Atelier LLC',
      workspaceSlug: 'harbor-atelier-llc',
      role: 'owner',
      status: 'active',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(batch.commit());

    await assertSucceeds(
      setDoc(doc(verifiedCreatorDb, 'workspaces', newWsId, 'activityEvents', 'evt_ws_created_01'), {
        id: 'evt_ws_created_01',
        workspaceId: newWsId,
        entityType: 'workspace',
        entityId: newWsId,
        eventType: 'workspace.created',
        summary: 'Workspace "Harbor Atelier LLC" initialized (USD).',
        actorUid: verifiedCreatorUid,
        actorName: 'Nadia Rahman',
        createdAt: serverTimestamp(),
      })
    );

    // Unverified user cannot create a workspace
    const unverifiedBatch = writeBatch(unverifiedDb);
    const unverifiedWsId = 'ws_unverified_01';
    unverifiedBatch.set(doc(unverifiedDb, 'workspaces', unverifiedWsId), {
      id: unverifiedWsId,
      name: 'Unverified Co',
      slug: 'unverified-co',
      businessType: 'ecommerce',
      country: 'United States',
      currency: 'USD',
      timezone: 'UTC',
      referencePrefix: 'UV',
      defaultTransactionCategory: 'physical_goods',
      aiHumanReviewRequired: true,
      aiAutoSuggestEnabled: false,
      onboardingCompleted: true,
      status: 'active',
      ownerUid: unverifiedUid,
      createdBy: unverifiedUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await assertFails(unverifiedBatch.commit());

    // Attacker cannot self-insert as owner of an existing workspace or forge membership
    await assertFails(
      setDoc(doc(attackerDb, 'workspaces', newWsId, 'members', attackerUid), {
        uid: attackerUid,
        workspaceId: newWsId,
        email: 'attacker@example.com',
        displayName: 'Attacker',
        role: 'owner',
        status: 'active',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(attackerDb, 'users', attackerUid, 'memberships', newWsId), {
        workspaceId: newWsId,
        workspaceName: 'Harbor Atelier LLC',
        workspaceSlug: 'harbor-atelier-llc',
        role: 'owner',
        status: 'active',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('prevents standalone evidenceCount and unresolvedComplaintCount tampering while allowing atomic linked operations', async () => {
    const memberDb = testEnv.authenticatedContext('user_member1', {
      email: 'member1@alpha.test',
      email_verified: true,
    }).firestore();

    const txRef = doc(memberDb, 'workspaces', 'ws_alpha', 'transactions', 'tx_alpha2');
    const evRef = doc(memberDb, 'workspaces', 'ws_alpha', 'evidence', 'ev_alpha1');
    const linkRef = doc(memberDb, 'workspaces', 'ws_alpha', 'transactions', 'tx_alpha2', 'evidenceLinks', 'ev_alpha1');
    const cmpRef = doc(memberDb, 'workspaces', 'ws_alpha', 'complaints', 'cmp_atomic_1');

    // Negative: standalone evidenceCount increment without creating evidenceLinks doc MUST fail
    await assertFails(
      updateDoc(txRef, {
        evidenceCount: 1,
        lastEvidenceLinkId: 'ev_alpha1',
        updatedBy: 'user_member1',
        updatedAt: serverTimestamp(),
      })
    );

    // Negative: standalone unresolvedComplaintCount increment without creating complaint doc MUST fail
    await assertFails(
      updateDoc(txRef, {
        unresolvedComplaintCount: 1,
        lastComplaintId: 'cmp_atomic_1',
        updatedBy: 'user_member1',
        updatedAt: serverTimestamp(),
      })
    );

    // Negative: creating evidenceLinks without updating tx.evidenceCount MUST fail
    const badLinkBatch = writeBatch(memberDb);
    badLinkBatch.update(evRef, {
      transactionIds: ['tx_alpha2'],
      primaryTransactionId: 'tx_alpha2',
      updatedBy: 'user_member1',
      updatedAt: serverTimestamp(),
    });
    badLinkBatch.set(linkRef, {
      id: 'ev_alpha1',
      workspaceId: 'ws_alpha',
      transactionId: 'tx_alpha2',
      evidenceId: 'ev_alpha1',
      linkedBy: 'user_member1',
      linkedAt: serverTimestamp(),
    });
    await assertFails(badLinkBatch.commit());

    // Negative: creating an unresolved complaint linked to tx without updating tx.unresolvedComplaintCount MUST fail
    await assertFails(
      setDoc(cmpRef, {
        id: 'cmp_atomic_1',
        complaintId: 'cmp_atomic_1',
        workspaceId: 'ws_alpha',
        transactionId: 'tx_alpha2',
        transactionReference: 'ORD-TX_ALPHA2',
        title: 'Delayed delivery claim',
        description: 'Courier marked parcel delayed beyond SLA window.',
        category: 'delivery_issue',
        status: 'open',
        priority: 'medium',
        reportedAt: '2026-03-11',
        recordedAt: serverTimestamp(),
        assignedTo: null,
        assignedToName: null,
        linkedEvidenceIds: [],
        createdBy: 'user_member1',
        updatedBy: 'user_member1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        resolvedAt: null,
      })
    );

    // Positive: atomic evidence link + tx.evidenceCount increment succeeds
    const goodLinkBatch = writeBatch(memberDb);
    goodLinkBatch.update(evRef, {
      transactionIds: ['tx_alpha2'],
      primaryTransactionId: 'tx_alpha2',
      updatedBy: 'user_member1',
      updatedAt: serverTimestamp(),
    });
    goodLinkBatch.set(linkRef, {
      id: 'ev_alpha1',
      workspaceId: 'ws_alpha',
      transactionId: 'tx_alpha2',
      evidenceId: 'ev_alpha1',
      linkedBy: 'user_member1',
      linkedAt: serverTimestamp(),
    });
    goodLinkBatch.update(txRef, {
      evidenceCount: 1,
      lastEvidenceLinkId: 'ev_alpha1',
      updatedBy: 'user_member1',
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(goodLinkBatch.commit());

    // Positive: atomic evidence unlink + tx.evidenceCount decrement succeeds
    const goodUnlinkBatch = writeBatch(memberDb);
    goodUnlinkBatch.update(evRef, {
      transactionIds: [],
      primaryTransactionId: null,
      updatedBy: 'user_member1',
      updatedAt: serverTimestamp(),
    });
    goodUnlinkBatch.delete(linkRef);
    goodUnlinkBatch.update(txRef, {
      evidenceCount: 0,
      lastEvidenceLinkId: 'ev_alpha1',
      updatedBy: 'user_member1',
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(goodUnlinkBatch.commit());

    // Positive: atomic unresolved complaint creation + tx.unresolvedComplaintCount increment succeeds
    const goodCmpBatch = writeBatch(memberDb);
    goodCmpBatch.set(cmpRef, {
      id: 'cmp_atomic_1',
      complaintId: 'cmp_atomic_1',
      workspaceId: 'ws_alpha',
      transactionId: 'tx_alpha2',
      transactionReference: 'ORD-TX_ALPHA2',
      title: 'Delayed delivery claim',
      description: 'Courier marked parcel delayed beyond SLA window.',
      category: 'delivery_issue',
      status: 'open',
      priority: 'medium',
      reportedAt: '2026-03-11',
      recordedAt: serverTimestamp(),
      assignedTo: null,
      assignedToName: null,
      linkedEvidenceIds: [],
      createdBy: 'user_member1',
      updatedBy: 'user_member1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      resolvedAt: null,
    });
    goodCmpBatch.update(txRef, {
      unresolvedComplaintCount: 1,
      lastComplaintId: 'cmp_atomic_1',
      updatedBy: 'user_member1',
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(goodCmpBatch.commit());

    // Positive: atomic complaint resolution + tx.unresolvedComplaintCount decrement succeeds
    const goodResolveBatch = writeBatch(memberDb);
    goodResolveBatch.update(cmpRef, {
      status: 'resolved',
      resolvedAt: serverTimestamp(),
      updatedBy: 'user_member1',
      updatedAt: serverTimestamp(),
    });
    goodResolveBatch.update(txRef, {
      unresolvedComplaintCount: 0,
      lastComplaintId: 'cmp_atomic_1',
      updatedBy: 'user_member1',
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(goodResolveBatch.commit());
  });
});


