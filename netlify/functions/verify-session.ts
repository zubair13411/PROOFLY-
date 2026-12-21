import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { verifyFirebaseBearerToken } from '../../src/server/firebaseTokenVerifier';
import { handleVerifySession } from '../../src/server/handlers/apiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/verify-session',
    handler: ({ authHeader }) =>
      handleVerifySession({
        authHeader,
        verifyToken: verifyFirebaseBearerToken,
      }),
  });
