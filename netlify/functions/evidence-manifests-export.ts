import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleExportEvidenceManifestPackage } from '../../src/server/handlers/evidenceManifestHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/evidence/manifests/export',
    handler: ({ authHeader, query, clientIp }) =>
      handleExportEvidenceManifestPackage({ authHeader, query, clientIp }),
  });
