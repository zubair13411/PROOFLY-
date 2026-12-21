import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminLeaveWorkspace } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/members/leave',
    handler: ({ authHeader, rawBody }) =>
      handleAdminLeaveWorkspace({ authHeader, rawBody }),
  });
