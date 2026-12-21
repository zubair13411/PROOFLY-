import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleRedactionGenerate } from '../../src/server/handlers/redactionHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/redaction/generate',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleRedactionGenerate({ authHeader, rawBody, clientIp }),
  });
