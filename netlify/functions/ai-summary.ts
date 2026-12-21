import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAiTransactionSummary } from '../../src/server/handlers/aiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/ai/summary',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAiTransactionSummary({ authHeader, rawBody, clientIp }),
  });
