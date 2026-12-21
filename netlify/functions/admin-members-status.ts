import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminUpdateMemberStatus } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/members/status',
    handler: ({ authHeader, rawBody }) =>
      handleAdminUpdateMemberStatus({ authHeader, rawBody }),
  });
