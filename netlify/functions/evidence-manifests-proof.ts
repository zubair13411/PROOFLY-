import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleGetEvidenceMerkleProof } from '../../src/server/handlers/evidenceManifestHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'GET',
    routeKey: '/api/evidence/manifests/proof',
    handler: ({ authHeader, query, clientIp }) =>
      handleGetEvidenceMerkleProof({ authHeader, query, clientIp }),
  });
