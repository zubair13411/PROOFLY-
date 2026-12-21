import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createFeatureCDemoAdapter } from './featureCDemoAdapter';
import {
  verifyMerkleInclusionProof,
  verifyPortableVerificationPackageLocally,
} from '../../utils/evidenceMerkleTree';

test('featureCDemoAdapter initializes 2 linked synthetic manifests with >= 6 records', async () => {
  const adapter = createFeatureCDemoAdapter();
  const { head, manifests } = await adapter.listManifests(10);

  assert.equal(adapter.mode, 'demo');
  assert.equal(manifests.length, 2);
  assert.equal(manifests[0].sequenceNumber, 2);
  assert.equal(manifests[1].sequenceNumber, 1);

  assert.equal(manifests[1].leafCount, 6);
  assert.equal(manifests[1].previousManifestId, null);
  assert.equal(manifests[1].previousManifestHash, null);

  assert.equal(manifests[0].leafCount, 7);
  assert.equal(manifests[0].previousManifestId, manifests[1].manifestId);
  assert.equal(manifests[0].previousManifestHash, manifests[1].manifestHash);

  assert.ok(head);
  assert.equal(head.latestManifestId, manifests[0].manifestId);
  assert.equal(head.latestSequenceNumber, 2);
  assert.equal(head.latestMerkleRoot, manifests[0].merkleRoot);
});

test('featureCDemoAdapter verifies both synthetic manifests and all Merkle inclusion proofs', async () => {
  const adapter = createFeatureCDemoAdapter();
  const { manifests } = await adapter.listManifests(10);

  for (const manifest of manifests) {
    const res = await adapter.verifyManifest(manifest.manifestId);
    assert.equal(res.verification.overallStatus, 'VERIFIED_COMPLETE');
    assert.equal(res.verification.manifestHashValid, true);
    assert.equal(res.verification.merkleRootValid, true);
    assert.equal(res.verification.leafSequenceValid, true);
    assert.equal(res.verification.previousChainLinkValid, true);
    assert.equal(res.verification.chainHeadAligned, true);

    const detail = await adapter.getManifestDetail(manifest.manifestId);
    assert.equal(detail.leaves.length, manifest.leafCount);
    for (const leaf of detail.leaves) {
      assert.ok(leaf.canonicalPayload.originalFileName.startsWith('DEMO_'));
      const { proof } = await adapter.getMerkleProof({
        manifestId: manifest.manifestId,
        evidenceId: leaf.evidenceId,
      });
      const verified = verifyMerkleInclusionProof(proof);
      assert.equal(verified.valid, true);
      assert.equal(verified.recomputedRoot, manifest.merkleRoot);
    }
  }
});

test('compareManifests diffs Manifest #1 vs Manifest #2 cleanly (5 unchanged, 1 modified, 1 added)', async () => {
  const adapter = createFeatureCDemoAdapter();
  const { manifests } = await adapter.listManifests(10);
  const man2 = manifests[0];
  const man1 = manifests[1];

  const { snapshotComparison } = await adapter.compareManifests({
    baseManifestId: man1.manifestId,
    targetManifestId: man2.manifestId,
  });

  assert.equal(snapshotComparison.unchangedCount, 5);
  assert.equal(snapshotComparison.addedInTarget.length, 1);
  assert.equal(snapshotComparison.addedInTarget[0].evidenceId, 'demo_ev_007');
  assert.equal(snapshotComparison.changedBetweenSnapshots.length, 1);
  assert.equal(snapshotComparison.changedBetweenSnapshots[0].evidenceId, 'demo_ev_004');
  assert.deepEqual(snapshotComparison.changedBetweenSnapshots[0].changedFields, [
    'integrityStatus',
    'lastIntegrityCheckAt',
    'reviewStatus',
    'updatedAt',
  ]);
  assert.equal(snapshotComparison.removedFromBase.length, 0);
});

test('exportManifestPackage passes offline check and buildTamperedPackageSample triggers INVALID_TAMPERED', async () => {
  const adapter = createFeatureCDemoAdapter();
  const { manifests } = await adapter.listManifests(10);
  const man2 = manifests[0];

  const { pkg } = await adapter.exportManifestPackage(man2.manifestId);
  const validReport = verifyPortableVerificationPackageLocally(pkg);
  assert.equal(validReport.overallStatus, 'VERIFIED_COMPLETE');
  assert.equal(validReport.merkleRootValid, true);
  assert.equal(validReport.manifestHashValid, true);
  assert.equal(validReport.allLeavesValid, true);

  assert.ok(adapter.buildTamperedPackageSample);
  const tamperedSample = await adapter.buildTamperedPackageSample(man2.manifestId);
  const tamperedReport = verifyPortableVerificationPackageLocally(tamperedSample.tamperedPackage);
  assert.equal(tamperedReport.overallStatus, 'INVALID_TAMPERED');
  assert.equal(tamperedReport.allLeavesValid, false);
  assert.equal(tamperedReport.merkleRootValid, false);
  assert.ok(tamperedReport.findings.some((f) => f.code === 'invalid_leaf_hash'));
});

test('createManifest advances synthetic chain and resetDemoState restores 2-manifest baseline', async () => {
  const adapter = createFeatureCDemoAdapter();
  const created = await adapter.createManifest({
    includesArchived: true,
    clientRequestId: 'demo_req_test_001',
    label: 'DEMO DATA · Test Snapshot #3',
  });
  assert.equal(created.manifest.sequenceNumber, 3);

  const afterCreate = await adapter.listManifests(10);
  assert.equal(afterCreate.manifests.length, 3);

  assert.ok(adapter.resetDemoState);
  await adapter.resetDemoState();
  const afterReset = await adapter.listManifests(10);
  assert.equal(afterReset.manifests.length, 2);
  assert.equal(afterReset.head?.latestSequenceNumber, 2);
});

test('Dev preview isolation: adapter uses zero Firebase/network calls and App.tsx gates preview on import.meta.env.DEV', () => {
  const adapterSource = fs.readFileSync(
    path.join(process.cwd(), 'src/services/integrity/featureCDemoAdapter.ts'),
    'utf8'
  );
  assert.equal(adapterSource.includes('firebase'), false);
  assert.equal(/\bfetch\s*\(/.test(adapterSource), false);

  const appSource = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appSource.includes('import.meta.env.DEV'));
  assert.ok(appSource.includes('path="/__dev/feature-c-preview"'));
  assert.ok(
    /path="\/app\/integrity"[\s\S]*?<ProtectedRoute>[\s\S]*?<IntegrityPage\s*\/>[\s\S]*?<\/ProtectedRoute>/.test(
      appSource
    )
  );
});
