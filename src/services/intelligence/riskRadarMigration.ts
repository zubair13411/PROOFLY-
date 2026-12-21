import type {
  RiskFindingReviewAction,
  RiskFindingStatus,
  RiskRadarFinding
} from '../../types/riskRadar';
import { actionToTargetStatus } from './riskRadarService';

export interface MigratedReviewEventRecord {
  id: string;
  workspaceId: string;
  findingId: string;
  action: RiskFindingReviewAction['action'];
  previousStatus: RiskFindingStatus;
  nextStatus: RiskFindingStatus;
  reviewerUid: string;
  reviewerName: string;
  notes: string | null;
  findingVersion: number;
  timestamp: string;
  legacyEntryId: string;
  migratedFromLegacy: true;
}

export interface LegacyReviewHistoryMigrationPlan {
  workspaceId: string;
  findingsInspected: number;
  legacyEntriesScanned: number;
  eventsToCreate: MigratedReviewEventRecord[];
  skippedAlreadyMigrated: number;
}

export interface LegacyReviewHistoryMigrationResult extends LegacyReviewHistoryMigrationPlan {
  dryRun: boolean;
  eventsWritten: number;
  legacyArraysUntouched: true;
}

function sanitizeIdSegment(input: string, maxLen: number): string {
  const cleaned = input.replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/_+/g, '_');
  const trimmed = cleaned.replace(/^_+|_+$/g, '') || 'entry';
  return trimmed.slice(0, maxLen);
}

/**
 * Deterministic, collision-free event document ID for legacy `reviewHistory` backfill.
 * Matches Firestore Rules ID grammar `^[a-zA-Z0-9_\-]+$` (4..128 chars).
 */
export function buildLegacyReviewEventId(
  findingId: string,
  index: number,
  entryId: string
): string {
  const safeFinding = sanitizeIdSegment(findingId, 48);
  const safeEntry = sanitizeIdSegment(entryId || `idx_${index}`, 48);
  const candidate = `mig_${safeFinding}_${index}_${safeEntry}`;
  return candidate.slice(0, 128);
}

/**
 * Computes a deterministic, idempotent migration plan from legacy inline
 * `finding.reviewHistory` arrays to immutable `reviewEvents` subcollection documents.
 * Never deletes or modifies historical entries on parent finding documents.
 */
export function planLegacyReviewHistoryMigration(params: {
  workspaceId: string;
  findings: ReadonlyArray<RiskRadarFinding>;
  existingEventsByFinding?: ReadonlyMap<string, ReadonlyArray<RiskFindingReviewAction>>;
}): LegacyReviewHistoryMigrationPlan {
  const { workspaceId, findings, existingEventsByFinding } = params;
  const eventsToCreate: MigratedReviewEventRecord[] = [];
  let legacyEntriesScanned = 0;
  let skippedAlreadyMigrated = 0;

  for (const finding of findings) {
    const legacyList = Array.isArray(finding.reviewHistory) ? finding.reviewHistory : [];
    if (legacyList.length === 0) continue;

    const existingEvents = existingEventsByFinding?.get(finding.id) || [];
    const existingIds = new Set(existingEvents.map((e) => e.id));
    const existingLegacyIds = new Set(
      existingEvents.map((e) => e.legacyEntryId).filter((v): v is string => Boolean(v))
    );

    let inferredPrevStatus: RiskFindingStatus = 'open';
    legacyList.forEach((entry, index) => {
      legacyEntriesScanned += 1;
      const legacyId = entry.id || `legacy_${index}`;
      const deterministicId = buildLegacyReviewEventId(finding.id, index, legacyId);
      const nextStatus: RiskFindingStatus =
        entry.nextStatus || actionToTargetStatus(entry.action || 'acknowledge');
      const previousStatus: RiskFindingStatus = entry.previousStatus || inferredPrevStatus;
      inferredPrevStatus = nextStatus;

      if (
        existingIds.has(deterministicId) ||
        existingIds.has(legacyId) ||
        existingLegacyIds.has(legacyId)
      ) {
        skippedAlreadyMigrated += 1;
        return;
      }

      eventsToCreate.push({
        id: deterministicId,
        workspaceId: finding.workspaceId || workspaceId,
        findingId: finding.id,
        action: entry.action || 'acknowledge',
        previousStatus,
        nextStatus,
        reviewerUid: entry.reviewerUid || 'legacy_system',
        reviewerName: entry.reviewerName || 'Historical Reviewer',
        notes: entry.notes ?? null,
        findingVersion:
          typeof entry.findingVersion === 'number' && entry.findingVersion >= 1
            ? entry.findingVersion
            : index + 1,
        timestamp: entry.timestamp || finding.firstObservedAt,
        legacyEntryId: legacyId,
        migratedFromLegacy: true
      });
    });
  }

  return {
    workspaceId,
    findingsInspected: findings.length,
    legacyEntriesScanned,
    eventsToCreate,
    skippedAlreadyMigrated
  };
}

/**
 * Executes legacy `reviewHistory` migration in dry-run mode by default, or against an explicit
 * Admin SDK / test-fixture writer without mutating or deleting legacy finding arrays.
 */
export async function runLegacyReviewHistoryMigration(params: {
  workspaceId: string;
  findings: ReadonlyArray<RiskRadarFinding>;
  existingEventsByFinding?: ReadonlyMap<string, ReadonlyArray<RiskFindingReviewAction>>;
  dryRun?: boolean;
  writeMigratedEvents?: (events: ReadonlyArray<MigratedReviewEventRecord>) => Promise<number>;
}): Promise<LegacyReviewHistoryMigrationResult> {
  const dryRun = params.dryRun !== false;
  const plan = planLegacyReviewHistoryMigration({
    workspaceId: params.workspaceId,
    findings: params.findings,
    existingEventsByFinding: params.existingEventsByFinding
  });

  if (dryRun || plan.eventsToCreate.length === 0 || !params.writeMigratedEvents) {
    return {
      ...plan,
      dryRun,
      eventsWritten: 0,
      legacyArraysUntouched: true
    };
  }

  const eventsWritten = await params.writeMigratedEvents(plan.eventsToCreate);
  return {
    ...plan,
    dryRun: false,
    eventsWritten,
    legacyArraysUntouched: true
  };
}
