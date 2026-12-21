import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleRedactionScan } from '../../src/server/handlers/redactionHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/redaction/scan',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleRedactionScan({ authHeader, rawBody, clientIp }),
  });
