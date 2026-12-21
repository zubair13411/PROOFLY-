import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleVerifyEvidenceManifest } from '../../src/server/handlers/evidenceManifestHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/manifests/verify',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleVerifyEvidenceManifest({ authHeader, rawBody, clientIp }),
  });
