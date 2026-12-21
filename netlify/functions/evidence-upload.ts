import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import {
  MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
  handleEvidenceUpload,
} from '../../src/server/handlers/evidenceGateway';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/evidence/upload',
    maxBodyBytes: MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
    handler: ({ authHeader, rawBody }) =>
      handleEvidenceUpload({
        authHeader,
        rawBody,
      }),
  });
