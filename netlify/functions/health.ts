import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleHealthCheck } from '../../src/server/handlers/apiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/health',
    handler: () => handleHealthCheck(),
  });
