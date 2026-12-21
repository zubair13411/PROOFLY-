import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleCompareEvidenceManifest } from '../../src/server/handlers/evidenceManifestHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/manifests/compare',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleCompareEvidenceManifest({ authHeader, rawBody, clientIp }),
  });
