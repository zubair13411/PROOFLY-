import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminUpdateMemberRole } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/members/role',
    handler: ({ authHeader, rawBody }) =>
      handleAdminUpdateMemberRole({ authHeader, rawBody }),
  });
