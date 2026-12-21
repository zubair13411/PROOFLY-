import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminCreateInvitation } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/invitations/create',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAdminCreateInvitation({ authHeader, rawBody, clientIp }),
  });
