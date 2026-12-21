import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { verifyFirebaseBearerToken } from '../../src/server/firebaseTokenVerifier';
import { handleValidateRelationshipPayload } from '../../src/server/handlers/apiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/validate-relationship',
    handler: ({ authHeader, rawBody }) =>
      handleValidateRelationshipPayload({
        authHeader,
        rawBody,
        verifyToken: verifyFirebaseBearerToken,
      }),
  });
