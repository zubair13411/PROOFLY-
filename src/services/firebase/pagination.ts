import {
  getDocs,
  limit as firestoreLimit,
  orderBy,
  query,
  startAfter,
  type CollectionReference,
  type DocumentData,
  type OrderByDirection,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';

export const DEFAULT_FIRESTORE_PAGE_SIZE = 250;
export const DEFAULT_MAX_PAGES = 200;
export const DEFAULT_CHECKLIST_CONCURRENCY = 8;

export interface CursorPage<TItem, TCursor> {
  items: TItem[];
  lastCursor: TCursor | null;
  rawCount: number;
}

export interface PaginateCursorOptions<TItem, TCursor> {
  fetchPage: (
    cursor: TCursor | null,
    pageSize: number
  ) => Promise<CursorPage<TItem, TCursor>>;
  getId: (item: TItem) => string;
  pageSize?: number;
  maxPages?: number;
  resourceLabel?: string;
}

export interface PaginateCursorResult<TItem> {
  items: TItem[];
  pagesFetched: number;
  isPartial: boolean;
  warning?: string;
}

/**
 * Retrieves every page using a cursor-based pagination loop, deduplicating
 * across page boundaries and guarding against stalled cursors or runaway loops.
 * Query failures always propagate rather than returning partial data silently.
 */
export async function paginateWithCursor<TItem, TCursor>(
  options: PaginateCursorOptions<TItem, TCursor>
): Promise<PaginateCursorResult<TItem>> {
  const {
    fetchPage,
    getId,
    pageSize = DEFAULT_FIRESTORE_PAGE_SIZE,
    maxPages = DEFAULT_MAX_PAGES,
    resourceLabel = 'records',
  } = options;

  const safePageSize = Math.max(1, pageSize);
  const safeMaxPages = Math.max(1, maxPages);

  const items: TItem[] = [];
  const seenIds = new Set<string>();
  let cursor: TCursor | null = null;
  let pagesFetched = 0;

  while (pagesFetched < safeMaxPages) {
    const page = await fetchPage(cursor, safePageSize);
    pagesFetched += 1;

    for (const item of page.items) {
      const id = getId(item);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      items.push(item);
    }

    const reachedEnd = page.rawCount < safePageSize || page.lastCursor === null;
    if (reachedEnd) {
      return {
        items,
        pagesFetched,
        isPartial: false,
      };
    }

    if (cursor !== null && page.lastCursor === cursor) {
      return {
        items,
        pagesFetched,
        isPartial: true,
        warning: `Pagination cursor stalled while reading ${resourceLabel}; results may be incomplete.`,
      };
    }

    cursor = page.lastCursor;
  }

  return {
    items,
    pagesFetched,
    isPartial: true,
    warning: `Reached maximum pagination limit (${safeMaxPages} pages) while reading ${resourceLabel}; additional records exist.`,
  };
}

/**
 * Executes Firestore cursor pagination using stable DocumentSnapshot cursors.
 */
export async function fetchAllFirestoreCollectionDocs<TItem>(params: {
  collectionRef: CollectionReference<DocumentData>;
  orderByField: string | ReturnType<typeof import('firebase/firestore').documentId>;
  direction?: OrderByDirection;
  extraConstraints?: QueryConstraint[];
  mapDoc: (id: string, data: Record<string, unknown>) => TItem;
  getId: (item: TItem) => string;
  pageSize?: number;
  maxPages?: number;
  resourceLabel?: string;
}): Promise<PaginateCursorResult<TItem>> {
  const {
    collectionRef,
    orderByField,
    direction = 'desc',
    extraConstraints = [],
    mapDoc,
    getId,
    pageSize = DEFAULT_FIRESTORE_PAGE_SIZE,
    maxPages = DEFAULT_MAX_PAGES,
    resourceLabel,
  } = params;

  return paginateWithCursor<TItem, QueryDocumentSnapshot<DocumentData>>({
    pageSize,
    maxPages,
    resourceLabel,
    getId,
    fetchPage: async (cursor, limitCount) => {
      const constraints: QueryConstraint[] = [
        ...extraConstraints,
        orderBy(orderByField as Parameters<typeof orderBy>[0], direction),
      ];
      if (cursor) {
        constraints.push(startAfter(cursor));
      }
      constraints.push(firestoreLimit(limitCount));

      const snap = await getDocs(query(collectionRef, ...constraints));
      const items = snap.docs.map((d) => mapDoc(d.id, d.data()));
      const lastCursor =
        snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      return {
        items,
        lastCursor,
        rawCount: snap.docs.length,
      };
    },
  });
}

/**
 * Runs an async task over items with controlled concurrency so large workspaces
 * do not trigger unbounded parallel Firestore requests. Failures propagate.
 */
export async function mapWithConcurrency<TInput, TResult>(
  inputs: readonly TInput[],
  concurrency: number,
  worker: (item: TInput, index: number) => Promise<TResult>
): Promise<TResult[]> {
  if (inputs.length === 0) return [];
  const safeConcurrency = Math.max(1, Math.min(concurrency, inputs.length));
  const results = new Array<TResult>(inputs.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (true) {
      const current = nextIndex++;
      if (current >= inputs.length) break;
      results[current] = await worker(inputs[current], current);
    }
  };

  await Promise.all(
    Array.from({ length: safeConcurrency }, () => runWorker())
  );
  return results;
}
