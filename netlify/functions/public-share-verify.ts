import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleVerifyPublicShare } from '../../src/server/handlers/shareHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/public/share-verify',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleVerifyPublicShare({ authHeader, rawBody, clientIp }),
  });
