import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminRevokeShare } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/shares/revoke',
    handler: ({ authHeader, rawBody }) =>
      handleAdminRevokeShare({ authHeader, rawBody }),
  });
