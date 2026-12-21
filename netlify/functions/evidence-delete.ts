import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleEvidenceDelete } from '../../src/server/handlers/evidenceGateway';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: ['DELETE', 'POST'],
    routeKey: '/api/evidence/delete',
    handler: ({ authHeader, rawBody, query }) =>
      handleEvidenceDelete({
        authHeader,
        rawBody:
          rawBody && typeof rawBody === 'object' && Object.keys(rawBody as object).length > 0
            ? rawBody
            : query,
      }),
  });
