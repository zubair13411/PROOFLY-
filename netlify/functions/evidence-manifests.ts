import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleListEvidenceManifests } from '../../src/server/handlers/evidenceManifestHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/evidence/manifests',
    handler: ({ authHeader, query, clientIp }) =>
      handleListEvidenceManifests({ authHeader, query, clientIp }),
  });
