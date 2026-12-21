import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  createInMemoryLocalEvidenceVaultAdapter,
  saveLocalEvidenceUpload,
  setLocalEvidenceVaultAdapterForTests,
} from './localEvidenceVault';
import {
  createInMemoryLocalRedactionAdapter,
  setLocalRedactionAdapterForTests,
  setLocalRedactionProcessorsForTests,
} from './localRedactionVault';
import {
  RedactionClientError,
  createRealRedactionAdapter,
} from './redactionService';
import type { EvidenceRecord } from '../../types/evidence';

describe('redactionService Starter Tier fallback', () => {
  beforeEach(() => {
    setLocalEvidenceVaultAdapterForTests(createInMemoryLocalEvidenceVaultAdapter());
    setLocalRedactionAdapterForTests(createInMemoryLocalRedactionAdapter());
    setLocalRedactionProcessorsForTests(null);
  });

  afterEach(() => {
    setLocalEvidenceVaultAdapterForTests(null);
    setLocalRedactionAdapterForTests(null);
    setLocalRedactionProcessorsForTests(null);
  });

  it('routes ev_loc_ records straight to browser-local redaction without calling remote API', async () => {
    const localEv = await saveLocalEvidenceUpload({
      workspaceId: 'ws_starter',
      actorUid: 'uid_owner',
      actorName: 'Owner',
      originalFileName: 'contact.txt',
      safeFileName: 'contact.txt',
      canonicalContentType: 'text/plain',
      fileExtension: 'txt',
      fileBuffer: new TextEncoder().encode('Phone: +8801711223344').buffer,
      category: 'other',
      description: 'Local note',
      transactionIds: [],
    });

    let remoteCalled = false;
    const adapter = createRealRedactionAdapter(
      {
        workspaceId: 'ws_starter',
        workspaceName: 'Starter Shop',
        canScan: true,
        canApprove: true,
        actorUid: 'uid_owner',
        actorName: 'Owner',
        actorRole: 'owner',
      },
      {
        isAdminUnavailable: () => false,
        listWorkspaceEvidence: async () => [localEv],
        scanRemote: async () => {
          remoteCalled = true;
          throw new Error('Should not be called for ev_loc_');
        },
        listRemoteJobs: async () => {
          remoteCalled = true;
          throw new Error('Should not be called for ev_loc_');
        },
      }
    );

    const listRes = await adapter.listJobs(localEv.id);
    assert.equal(listRes.jobs.length, 0);
    assert.equal(remoteCalled, false);

    const scanRes = await adapter.scanEvidence({ evidenceId: localEv.id });
    assert.equal(remoteCalled, false);
    assert.ok(scanRes.job.id.startsWith('redjob_loc_'));
    assert.equal(scanRes.detections.length, 1);

    const detailRes = await adapter.getJobDetail(scanRes.job.id);
    assert.equal(detailRes.job.id, scanRes.job.id);

    const reviewRes = await adapter.reviewJob({
      jobId: scanRes.job.id,
      operation: 'bulk_approve',
    });
    assert.equal(reviewRes.planSummary.willRedactCount, 1);

    const genRes = await adapter.generateDerivative({
      jobId: scanRes.job.id,
      confirmed: true,
    });
    assert.equal(genRes.derivedEvidence.isRedactedDerivative, true);
  });

  it('falls back to browser-local redaction and caches Admin unavailability on 503 ADMIN_CREDENTIALS_REQUIRED', async () => {
    const cloudRecord: EvidenceRecord = {
      id: 'ev_cloud_txt_1',
      workspaceId: 'ws_starter',
      originalFileName: 'cloud_note.txt',
      safeFileName: 'cloud_note.txt',
      storagePath: 'workspaces/ws_starter/evidence/ev_cloud_txt_1/cloud_note.txt',
      fileSizeBytes: 28,
      contentType: 'text/plain',
      fileExtension: 'txt',
      category: 'other',
      description: 'Cloud note',
      uploadedBy: 'uid_owner',
      uploadedByName: 'Owner',
      uploadedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      updatedBy: 'uid_owner',
      transactionIds: [],
      primaryTransactionId: null,
      reviewStatus: 'pending_review',
      extractionStatus: 'not_requested',
      integrityStatus: 'hash_recorded',
      sha256: '',
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: null,
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
    };

    let markedUnavailable = false;
    const adapter = createRealRedactionAdapter(
      {
        workspaceId: 'ws_starter',
        workspaceName: 'Starter Shop',
        canScan: true,
        canApprove: true,
        actorUid: 'uid_owner',
        actorName: 'Owner',
        actorRole: 'owner',
      },
      {
        isAdminUnavailable: () => markedUnavailable,
        markAdminUnavailable: () => {
          markedUnavailable = true;
        },
        scanRemote: async () => {
          throw new RedactionClientError(
            'Privacy redaction requires Firebase Admin SDK IAM credentials.',
            503,
            'ADMIN_CREDENTIALS_REQUIRED'
          );
        },
        getEvidence: async () => cloudRecord,
        loadEvidenceBytes: async () =>
          new TextEncoder().encode('Email: starter@example.com'),
      }
    );

    const res = await adapter.scanEvidence({ evidenceId: cloudRecord.id });
    assert.equal(markedUnavailable, true);
    assert.ok(res.job.id.startsWith('redjob_loc_'));
    assert.equal(res.detections.length, 1);
  });
});
