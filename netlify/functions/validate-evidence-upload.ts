import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { verifyFirebaseBearerToken } from '../../src/server/firebaseTokenVerifier';
import { handleValidateEvidenceUploadPayload } from '../../src/server/handlers/apiHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/validate-evidence-upload',
    handler: ({ authHeader, rawBody }) =>
      handleValidateEvidenceUploadPayload({
        authHeader,
        rawBody,
        verifyToken: verifyFirebaseBearerToken,
      }),
  });
