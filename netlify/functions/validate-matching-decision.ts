import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { verifyFirebaseBearerToken } from '../../src/server/firebaseTokenVerifier';
import { handleValidateMatchingDecisionPayload } from '../../src/server/handlers/apiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/validate-matching-decision',
    handler: ({ authHeader, rawBody }) =>
      handleValidateMatchingDecisionPayload({
        authHeader,
        rawBody,
        verifyToken: verifyFirebaseBearerToken,
      }),
  });
