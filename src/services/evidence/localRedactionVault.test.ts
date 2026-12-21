import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { EvidenceRecord } from '../../types/evidence';
import {
  createInMemoryLocalEvidenceVaultAdapter,
  getLocalEvidenceBlob,
  getLocalEvidenceById,
  isLocalEvidenceRecord,
  saveLocalEvidenceUpload,
  setLocalEvidenceVaultAdapterForTests,
} from './localEvidenceVault';
import {
  createInMemoryLocalRedactionAdapter,
  generateLocalRedactedDerivative,
  getLocalRedactionJobDetail,
  listLocalRedactionJobs,
  reviewLocalRedactionJob,
  scanLocalRedactionEvidence,
  setLocalRedactionAdapterForTests,
  setLocalRedactionProcessorsForTests,
  type LocalRedactionContext,
} from './localRedactionVault';

function makeLocalCtx(
  overrides: Partial<LocalRedactionContext> & { workspaceId?: string; ownerUid?: string } = {}
): LocalRedactionContext {
  const workspaceId = overrides.workspaceId ?? 'ws_alpha';
  const ownerUid = overrides.ownerUid ?? 'uid_alice';
  return {
    workspaceId,
    ownerUid,
    actorName: overrides.actorName ?? 'Alice',
    actorRole: overrides.actorRole ?? 'owner',
    canScan: overrides.canScan ?? true,
    canApprove: overrides.canApprove ?? true,
    getEvidence:
      overrides.getEvidence ?? ((id) => getLocalEvidenceById(workspaceId, ownerUid, id)),
    loadEvidenceBytes:
      overrides.loadEvidenceBytes ??
      (async (ev) => {
        const blob = await getLocalEvidenceBlob(workspaceId, ownerUid, ev.id);
        return new Uint8Array(await blob.arrayBuffer());
      }),
    listWorkspaceEvidence: overrides.listWorkspaceEvidence,
  };
}

describe('localRedactionVault browser-local privacy redaction', () => {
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

  it('scans TXT files, masks secrets, generates verified derivative, and preserves original + isolation', async () => {
    const rawContent = [
      'Customer: Tariq Rahman',
      'Email: tariq.rahman@example.com',
      'bKash: 01712345678',
      'Secret Ref: INTERNAL-TAG-991',
    ].join('\n');

    const original = await saveLocalEvidenceUpload({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      actorName: 'Alice',
      originalFileName: 'payout_note.txt',
      safeFileName: 'payout_note.txt',
      canonicalContentType: 'text/plain',
      fileExtension: 'txt',
      fileBuffer: new TextEncoder().encode(rawContent).buffer,
      category: 'customer_message',
      description: 'Customer payout note',
      transactionIds: ['tx_777'],
    });

    const aliceCtx = makeLocalCtx({ workspaceId: 'ws_alpha', ownerUid: 'uid_alice' });
    const scanRes = await scanLocalRedactionEvidence(aliceCtx, {
      evidenceId: original.id,
    });

    assert.ok(scanRes.detections.length >= 2);
    for (const det of scanRes.detections) {
      assert.ok(!det.maskedPreview.includes('tariq.rahman@example.com'));
      assert.ok(!det.maskedPreview.includes('01712345678'));
    }

    // Add manual text target & bulk approve
    const manualRes = await reviewLocalRedactionJob(aliceCtx, {
      jobId: scanRes.job.id,
      operation: 'add_manual_text',
      manualText: {
        targetText: 'INTERNAL-TAG-991',
        label: 'Internal Tag',
      },
    });
    assert.equal(manualRes.planSummary.manualCount, 1);

    const approvedRes = await reviewLocalRedactionJob(aliceCtx, {
      jobId: scanRes.job.id,
      operation: 'bulk_approve',
    });
    assert.ok(approvedRes.planSummary.willRedactCount >= 3);

    // Different user/workspace cannot see Alice's job
    const bobCtx = makeLocalCtx({ workspaceId: 'ws_alpha', ownerUid: 'uid_bob' });
    const bobJobs = await listLocalRedactionJobs(bobCtx);
    assert.equal(bobJobs.jobs.length, 0);
    await assert.rejects(() => getLocalRedactionJobDetail(bobCtx, scanRes.job.id));

    const otherWsCtx = makeLocalCtx({ workspaceId: 'ws_beta', ownerUid: 'uid_alice' });
    assert.equal((await listLocalRedactionJobs(otherWsCtx)).jobs.length, 0);

    // Generate derivative
    const genRes = await generateLocalRedactedDerivative(aliceCtx, {
      jobId: scanRes.job.id,
      confirmed: true,
      clientRequestId: 'req_12345678',
      linkSameTransactions: true,
    });

    assert.equal(genRes.idempotentReplay, false);
    assert.equal(genRes.job.status, 'completed');
    assert.equal(genRes.job.verificationStatus, 'verified_redacted');
    assert.equal(genRes.derivedEvidence.isRedactedDerivative, true);
    assert.equal(genRes.derivedEvidence.originalEvidenceId, original.id);
    assert.equal(genRes.derivedEvidence.redactionVersion, 1);
    assert.deepEqual(genRes.derivedEvidence.transactionIds, ['tx_777']);
    assert.equal(isLocalEvidenceRecord(genRes.derivedEvidence), true);

    const derivedBlob = await getLocalEvidenceBlob('ws_alpha', 'uid_alice', genRes.derivedEvidence.id);
    const derivedText = await derivedBlob.text();
    assert.ok(!derivedText.includes('tariq.rahman@example.com'));
    assert.ok(!derivedText.includes('01712345678'));
    assert.ok(!derivedText.includes('INTERNAL-TAG-991'));
    assert.ok(derivedText.includes('[REDACTED]'));

    // Original remains completely unchanged
    const origBlob = await getLocalEvidenceBlob('ws_alpha', 'uid_alice', original.id);
    assert.equal(await origBlob.text(), rawContent);

    // Idempotent replay does not duplicate
    const replayRes = await generateLocalRedactedDerivative(aliceCtx, {
      jobId: scanRes.job.id,
      confirmed: true,
      clientRequestId: 'req_12345678',
    });
    assert.equal(replayRes.idempotentReplay, true);
    assert.equal(replayRes.derivedEvidence.id, genRes.derivedEvidence.id);
  });

  it('supports manual pixel box redaction on uploaded images (PNG/JPG)', async () => {
    // Valid 1x1 PNG bytes with explicit width/height in IHDR (100x50)
    const fakePng = new Uint8Array(24);
    fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    fakePng.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
    const dv = new DataView(fakePng.buffer);
    dv.setUint32(16, 640, false);
    dv.setUint32(20, 480, false);

    let capturedBoxes: Array<{ x: number; y: number; width: number; height: number }> = [];
    setLocalRedactionProcessorsForTests({
      redactImageBytes: async ({ boxes }) => {
        capturedBoxes = boxes;
        return {
          outputBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]),
          contentType: 'image/png',
          fileExtension: 'png',
          strippedMetadataFields: ['EXIF/APP1', 'PNG tEXt/zTXt/iTXt'],
        };
      },
    });

    const imageRecord = await saveLocalEvidenceUpload({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      actorName: 'Alice',
      originalFileName: 'id_photo.png',
      safeFileName: 'id_photo.png',
      canonicalContentType: 'image/png',
      fileExtension: 'png',
      fileBuffer: fakePng.buffer,
      category: 'photo_proof',
      description: 'Uploaded customer photo',
      transactionIds: ['tx_img_1'],
    });

    const aliceCtx = makeLocalCtx({ workspaceId: 'ws_alpha', ownerUid: 'uid_alice' });
    const scanRes = await scanLocalRedactionEvidence(aliceCtx, {
      evidenceId: imageRecord.id,
    });

    assert.equal(scanRes.job.ocrStatus, 'unavailable');
    assert.equal(scanRes.job.scanCompleteness, 'partial');
    assert.equal(scanRes.job.pages[0]?.width, 640);
    assert.equal(scanRes.job.pages[0]?.height, 480);

    const boxRes = await reviewLocalRedactionJob(aliceCtx, {
      jobId: scanRes.job.id,
      operation: 'add_manual_box',
      manualBox: {
        pageNumber: 1,
        bbox: { x: 0.1, y: 0.2, width: 0.35, height: 0.12 },
        label: 'Phone Region',
      },
    });
    assert.equal(boxRes.planSummary.willRedactCount, 1);

    const genRes = await generateLocalRedactedDerivative(aliceCtx, {
      jobId: scanRes.job.id,
      confirmed: true,
      linkSameTransactions: true,
    });

    assert.equal(capturedBoxes.length, 1);
    assert.equal(genRes.derivedEvidence.isRedactedDerivative, true);
    assert.equal(genRes.derivedEvidence.approvedDetectionCount, 1);
    assert.deepEqual(genRes.derivedEvidence.transactionIds, ['tx_img_1']);
  });

  it('extracts, scrubs, and post-verifies real PDF documents in local mode', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.setTitle('Confidential Customer Receipt');
    doc.setAuthor('Alice Seller');
    const page = doc.addPage([612, 792]);
    page.drawText('Invoice #INV-5501', { x: 50, y: 720, size: 12, font });
    page.drawText('Email: buyer.secret@example.org', { x: 50, y: 690, size: 11, font });
    page.drawText('bKash: 01819876543', { x: 50, y: 660, size: 11, font });
    const pdfBytes = await doc.save();

    const ab = new ArrayBuffer(pdfBytes.byteLength);
    new Uint8Array(ab).set(pdfBytes);

    const pdfRecord = await saveLocalEvidenceUpload({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      actorName: 'Alice',
      originalFileName: 'invoice_5501.pdf',
      safeFileName: 'invoice_5501.pdf',
      canonicalContentType: 'application/pdf',
      fileExtension: 'pdf',
      fileBuffer: ab,
      category: 'invoice',
      description: 'PDF invoice',
      transactionIds: [],
    });

    const aliceCtx = makeLocalCtx({ workspaceId: 'ws_alpha', ownerUid: 'uid_alice' });
    const scanRes = await scanLocalRedactionEvidence(aliceCtx, { evidenceId: pdfRecord.id });
    assert.ok(scanRes.detections.length >= 2);
    assert.equal(scanRes.job.scanCompleteness, 'complete');

    await reviewLocalRedactionJob(aliceCtx, {
      jobId: scanRes.job.id,
      operation: 'bulk_approve',
    });

    const genRes = await generateLocalRedactedDerivative(aliceCtx, {
      jobId: scanRes.job.id,
      confirmed: true,
    });
    assert.equal(genRes.job.verificationStatus, 'verified_redacted');
    assert.ok(genRes.job.strippedMetadataFields.some((f) => f.includes('Title')));

    const outBlob = await getLocalEvidenceBlob('ws_alpha', 'uid_alice', genRes.derivedEvidence.id);
    const outPdf = await PDFDocument.load(await outBlob.arrayBuffer());
    assert.equal(outPdf.getTitle() ?? '', '');
    assert.equal(outPdf.getAuthor() ?? '', '');
  });

  it('enforces RBAC permissions on scan, approve, and generate', async () => {
    const record: EvidenceRecord = await saveLocalEvidenceUpload({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      actorName: 'Alice',
      originalFileName: 'note.txt',
      safeFileName: 'note.txt',
      canonicalContentType: 'text/plain',
      fileExtension: 'txt',
      fileBuffer: new TextEncoder().encode('Email: a@b.com').buffer,
      category: 'other',
      description: 'Note',
      transactionIds: [],
    });

    const viewerCtx = makeLocalCtx({
      workspaceId: 'ws_alpha',
      ownerUid: 'uid_alice',
      canScan: false,
      canApprove: false,
    });
    await assert.rejects(
      () => scanLocalRedactionEvidence(viewerCtx, { evidenceId: record.id }),
      /lacks permission/i
    );

    const scannerOnlyCtx = makeLocalCtx({
      workspaceId: 'ws_alpha',
      ownerUid: 'uid_alice',
      canScan: true,
      canApprove: false,
    });
    const scanRes = await scanLocalRedactionEvidence(scannerOnlyCtx, { evidenceId: record.id });
    await assert.rejects(
      () =>
        reviewLocalRedactionJob(scannerOnlyCtx, {
          jobId: scanRes.job.id,
          operation: 'bulk_approve',
        }),
      /lacks approval permission/i
    );
    await assert.rejects(
      () =>
        generateLocalRedactedDerivative(scannerOnlyCtx, {
          jobId: scanRes.job.id,
          confirmed: true,
        }),
      /lacks approval permission/i
    );
  });
});
