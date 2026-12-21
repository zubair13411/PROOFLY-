import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleGetEvidenceManifestDetail } from '../../src/server/handlers/evidenceManifestHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/evidence/manifests/detail',
    handler: ({ authHeader, query, clientIp }) =>
      handleGetEvidenceManifestDetail({ authHeader, query, clientIp }),
  });
