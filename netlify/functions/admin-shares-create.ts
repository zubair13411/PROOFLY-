import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminCreateShare } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/shares/create',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAdminCreateShare({ authHeader, rawBody, clientIp }),
  });
