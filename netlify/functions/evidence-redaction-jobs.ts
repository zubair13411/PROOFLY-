import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleRedactionListJobs } from '../../src/server/handlers/redactionHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/evidence/redaction/jobs',
    handler: ({ authHeader, query, clientIp }) =>
      handleRedactionListJobs({ authHeader, query, clientIp }),
  });
