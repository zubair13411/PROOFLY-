import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAiCrossConsistency } from '../../src/server/handlers/aiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/ai/consistency',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAiCrossConsistency({ authHeader, rawBody, clientIp }),
  });
