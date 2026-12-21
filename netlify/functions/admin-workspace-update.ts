import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminUpdateWorkspace } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/workspace/update',
    handler: ({ authHeader, rawBody }) =>
      handleAdminUpdateWorkspace({ authHeader, rawBody }),
  });
