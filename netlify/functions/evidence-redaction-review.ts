import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleRedactionReview } from '../../src/server/handlers/redactionHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/redaction/review',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleRedactionReview({ authHeader, rawBody, clientIp }),
  });
