import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAiEvidenceSearch } from '../../src/server/handlers/aiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/ai/search',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAiEvidenceSearch({ authHeader, rawBody, clientIp }),
  });
