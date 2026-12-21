import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminListAuditLogs } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/admin/audit-logs',
    handler: ({ authHeader, query }) =>
      handleAdminListAuditLogs({ authHeader, query }),
  });
