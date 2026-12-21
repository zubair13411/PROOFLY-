import React, { useMemo } from 'react';
import { CheckCircle2, Copy, FileSearch, GitCommitHorizontal } from 'lucide-react';
import type { EvidenceManifestLeafRecord, EvidenceMerkleProof } from '../../types/evidenceManifest';
import { buildMerkleTreeLevels } from '../../utils/evidenceMerkleTree';
import { SecondaryButton } from '../ui/Button';

interface MerkleTreeVisualizerProps {
  merkleRoot: string;
  leaves: EvidenceManifestLeafRecord[];
  selectedProof: EvidenceMerkleProof | null;
  loadingProofForId: string | null;
  onSelectLeafProof: (evidenceId: string) => void;
  onCopyHash: (label: string, value: string) => void;
}

export const MerkleTreeVisualizer: React.FC<MerkleTreeVisualizerProps> = ({
  merkleRoot,
  leaves,
  selectedProof,
  loadingProofForId,
  onSelectLeafProof,
  onCopyHash,
}) => {
  const orderedLeaves = useMemo(
    () => [...leaves].sort((a, b) => a.leafIndex - b.leafIndex),
    [leaves]
  );

  const tree = useMemo(
    () => buildMerkleTreeLevels(orderedLeaves.map((l) => l.leafHash)),
    [orderedLeaves]
  );

  const pathHighlight = useMemo(() => {
    const activeByLevel = new Map<number, number>();
    const siblingByLevel = new Map<number, number>();
    if (!selectedProof) {
      return { activeByLevel, siblingByLevel };
    }

    let idx = selectedProof.leafIndex;
    for (let lvl = 0; lvl < tree.levels.length; lvl += 1) {
      activeByLevel.set(lvl, idx);
      if (lvl < tree.levels.length - 1) {
        const levelLen = tree.levels[lvl].length;
        const sibIdx = idx % 2 === 1 ? idx - 1 : idx + 1 < levelLen ? idx + 1 : idx;
        siblingByLevel.set(lvl, sibIdx);
      }
      idx = Math.floor(idx / 2);
    }

    return { activeByLevel, siblingByLevel };
  }, [selectedProof, tree.levels]);

  if (orderedLeaves.length === 0) {
    return (
      <div className="rounded-[4px] border border-dashed border-neutral-border bg-ivory p-8 text-center text-xs text-slate space-y-2">
        <div className="font-semibold text-ink">Empty Merkle Tree (0 Leaves)</div>
        <p className="font-mono text-[11px] break-all text-ink">{merkleRoot}</p>
        <p>Domain-separated empty Merkle root recorded cleanly.</p>
      </div>
    );
  }

  const topDownLevels = [...tree.levels]
    .map((nodes, levelIndex) => ({ levelIndex, nodes }))
    .reverse();

  const activeProofLeaf = selectedProof
    ? orderedLeaves.find((l) => l.evidenceId === selectedProof.evidenceId) ?? null
    : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate">
        <p>
          Click any leaf node at the bottom to compute and highlight its Merkle inclusion path up to
          the root.
        </p>
        <div className="flex flex-wrap items-center gap-4 text-[11px] font-medium">
          <span className="inline-flex items-center gap-1.5 text-ink">
            <span className="h-2.5 w-2.5 rounded-[2px] border border-ink bg-ink inline-block" />
            Active Proof Path
          </span>
          <span className="inline-flex items-center gap-1.5 text-brass-text">
            <span className="h-2.5 w-2.5 rounded-[2px] border border-brass bg-ivory-elevated inline-block" />
            Sibling Witness
          </span>
        </div>
      </div>

      {activeProofLeaf && (
        <div className="rounded-[4px] border border-neutral-border bg-ivory px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 text-green-700 shrink-0" aria-hidden="true" />
            <span className="font-medium text-ink truncate">
              Highlighting Leaf #{activeProofLeaf.leafIndex}:{' '}
              {activeProofLeaf.canonicalPayload.originalFileName}
            </span>
            <span aria-hidden="true" className="text-slate">
              ·
            </span>
            <span className="font-mono text-[11px] text-slate whitespace-nowrap shrink-0">
              {selectedProof?.siblings.length ?? 0} sibling step(s)
            </span>
          </div>
          <span className="font-mono text-[11px] text-ink">
            Root match: {tree.merkleRoot === merkleRoot ? 'EXACT' : 'MISMATCH'}
          </span>
        </div>
      )}

      <div className="space-y-4 overflow-x-auto pb-1">
        {topDownLevels.map(({ levelIndex, nodes }) => {
          const isRootLevel = levelIndex === tree.levels.length - 1;
          const isLeafLevel = levelIndex === 0;
          const activeIdx = pathHighlight.activeByLevel.get(levelIndex);
          const siblingIdx = pathHighlight.siblingByLevel.get(levelIndex);

          return (
            <div
              key={levelIndex}
              className="rounded-[4px] border border-neutral-border bg-ivory/50 p-3 space-y-2.5 min-w-[300px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate">
                <span className="font-semibold text-ink">
                  {isRootLevel
                    ? `Level ${levelIndex} · Merkle Root`
                    : isLeafLevel
                      ? `Level 0 · Canonical Evidence Leaves (${nodes.length})`
                      : `Level ${levelIndex} · Internal Branch Nodes (${nodes.length})`}
                </span>
                <span className="font-mono">
                  {!isRootLevel && nodes.length % 2 === 1
                    ? 'Odd node count: rightmost digest self-paired when hashing up'
                    : isRootLevel
                      ? 'SHA-256 commitment over all leaves'
                      : 'Pairwise domain-separated hashes'}
                </span>
              </div>

              <div
                className={
                  isRootLevel
                    ? 'grid grid-cols-1 gap-2'
                    : isLeafLevel
                      ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2'
                      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2'
                }
              >
                {nodes.map((hash, nodeIdx) => {
                  const isOnActivePath = activeIdx === nodeIdx;
                  const isSibling = siblingIdx === nodeIdx && activeIdx !== nodeIdx;
                  const isSelfDuplicated =
                    !isRootLevel && nodes.length % 2 === 1 && nodeIdx === nodes.length - 1;
                  const leaf = isLeafLevel ? orderedLeaves[nodeIdx] : null;
                  const isLoadingThis = leaf && loadingProofForId === leaf.evidenceId;

                  const nodeTone = isOnActivePath
                    ? 'border-ink bg-ink text-ivory'
                    : isSibling
                      ? 'border-brass bg-ivory-elevated text-ink'
                      : 'border-neutral-border bg-white text-ink';

                  return (
                    <div
                      key={`${levelIndex}-${nodeIdx}`}
                      className={`rounded-[4px] border p-2.5 text-xs transition-colors ${nodeTone}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-mono text-[10px] font-semibold ${
                            isOnActivePath ? 'text-brass' : 'text-slate'
                          }`}
                        >
                          {isRootLevel
                            ? 'ROOT'
                            : isLeafLevel
                              ? `LEAF #${nodeIdx}`
                              : `NODE [${levelIndex}.${nodeIdx}]`}
                          {isSibling ? ' · SIBLING WITNESS' : ''}
                          {isSelfDuplicated ? ' · SELF-PAIRED' : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => onCopyHash(`Node hash`, hash)}
                          aria-label={`Copy hash for level ${levelIndex} node ${nodeIdx}`}
                          className={`p-0.5 cursor-pointer ${
                            isOnActivePath
                              ? 'text-ivory/80 hover:text-ivory'
                              : 'text-slate hover:text-ink'
                          }`}
                        >
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>

                      {leaf ? (
                        <div className="mt-1.5 space-y-1.5">
                          <div
                            className={`font-medium truncate ${
                              isOnActivePath ? 'text-ivory' : 'text-ink'
                            }`}
                            title={leaf.canonicalPayload.originalFileName}
                          >
                            {leaf.canonicalPayload.originalFileName}
                          </div>
                          <div
                            className={`font-mono text-[10px] truncate ${
                              isOnActivePath ? 'text-ivory/75' : 'text-slate'
                            }`}
                            title={hash}
                          >
                            {hash.slice(0, 18)}...{hash.slice(-8)}
                          </div>
                          <div className="pt-0.5">
                            <SecondaryButton
                              size="sm"
                              loading={Boolean(isLoadingThis)}
                              onClick={() => onSelectLeafProof(leaf.evidenceId)}
                              className="w-full"
                            >
                              <FileSearch className="h-3 w-3" aria-hidden="true" />
                              {isOnActivePath ? 'Proof Selected' : 'Inspect Proof'}
                            </SecondaryButton>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-1 space-y-1">
                          <div
                            className={`font-mono text-[11px] break-all ${
                              isOnActivePath ? 'text-ivory' : 'text-ink'
                            }`}
                          >
                            {isRootLevel ? hash : `${hash.slice(0, 20)}...${hash.slice(-8)}`}
                          </div>
                          {!isRootLevel && (
                            <div
                              className={`flex items-center gap-1 font-mono text-[10px] ${
                                isOnActivePath ? 'text-ivory/75' : 'text-slate'
                              }`}
                            >
                              <GitCommitHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>
                                Pairs L{levelIndex - 1}[{nodeIdx * 2}] + L{levelIndex - 1}[
                                {Math.min(
                                  nodeIdx * 2 + 1,
                                  (tree.levels[levelIndex - 1]?.length ?? 1) - 1
                                )}
                                ]
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
