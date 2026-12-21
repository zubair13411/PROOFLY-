import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminRevokeInvitation } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/invitations/revoke',
    handler: ({ authHeader, rawBody }) =>
      handleAdminRevokeInvitation({ authHeader, rawBody }),
  });
