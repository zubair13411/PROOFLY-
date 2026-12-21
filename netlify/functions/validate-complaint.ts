import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { verifyFirebaseBearerToken } from '../../src/server/firebaseTokenVerifier';
import { handleValidateComplaintPayload } from '../../src/server/handlers/apiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/validate-complaint',
    handler: ({ authHeader, rawBody }) =>
      handleValidateComplaintPayload({
        authHeader,
        rawBody,
        verifyToken: verifyFirebaseBearerToken,
      }),
  });
