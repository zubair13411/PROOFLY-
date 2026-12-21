import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleCreateEvidenceManifest } from '../../src/server/handlers/evidenceManifestHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/manifests/create',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleCreateEvidenceManifest({ authHeader, rawBody, clientIp }),
  });
