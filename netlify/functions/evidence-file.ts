import {
  dispatchBinaryNetlifyFunction,
  type NetlifyEventLike,
} from '../../src/server/netlifyAdapter';
import { handleEvidenceRetrieve } from '../../src/server/handlers/evidenceGateway';

export const handler = (event: NetlifyEventLike) =>
  dispatchBinaryNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/evidence/file',
    handler: ({ authHeader, query }) =>
      handleEvidenceRetrieve({
        authHeader,
        query,
      }),
  });
