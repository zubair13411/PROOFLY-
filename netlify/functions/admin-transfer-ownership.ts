import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminTransferOwnership } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/workspace/transfer-ownership',
    handler: ({ authHeader, rawBody }) =>
      handleAdminTransferOwnership({ authHeader, rawBody }),
  });
