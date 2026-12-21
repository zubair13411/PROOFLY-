import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminAcceptInvitation } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/invitations/accept',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAdminAcceptInvitation({ authHeader, rawBody, clientIp }),
  });
