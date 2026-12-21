import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleEvidenceSyncReconcile } from '../../src/server/handlers/evidenceGateway';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/sync-reconcile',
    handler: ({ authHeader, rawBody }) =>
      handleEvidenceSyncReconcile({
        authHeader,
        rawBody,
      }),
  });
