import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleEvidenceIntegrityRecheck } from '../../src/server/handlers/evidenceGateway';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/recheck-integrity',
    handler: ({ authHeader, rawBody }) =>
      handleEvidenceIntegrityRecheck({ authHeader, rawBody }),
  });
