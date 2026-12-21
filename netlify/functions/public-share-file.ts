import {
  dispatchBinaryNetlifyFunction,
  type NetlifyEventLike,
} from '../../src/server/netlifyAdapter';
import { handlePublicShareFileRetrieve } from '../../src/server/handlers/evidenceGateway';

export const handler = (event: NetlifyEventLike) =>
  dispatchBinaryNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/public/share-file',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handlePublicShareFileRetrieve({
        authHeader,
        rawBody,
        clientIp,
      }),
  });
