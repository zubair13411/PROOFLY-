import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleRedactionGetDetail } from '../../src/server/handlers/redactionHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/evidence/redaction/detail',
    handler: ({ authHeader, query, clientIp }) =>
      handleRedactionGetDetail({ authHeader, query, clientIp }),
  });
