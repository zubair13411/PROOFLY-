import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { verifyFirebaseBearerToken } from '../../src/server/firebaseTokenVerifier';
import { handleValidateTransactionPayload } from '../../src/server/handlers/apiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/validate-transaction',
    handler: ({ authHeader, rawBody }) =>
      handleValidateTransactionPayload({
        authHeader,
        rawBody,
        verifyToken: verifyFirebaseBearerToken,
      }),
  });
