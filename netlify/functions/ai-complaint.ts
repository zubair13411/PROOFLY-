import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAiComplaintAnalysis } from '../../src/server/handlers/aiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/ai/complaint',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAiComplaintAnalysis({ authHeader, rawBody, clientIp }),
  });
