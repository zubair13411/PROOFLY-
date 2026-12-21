import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAiExtractEvidence } from '../../src/server/handlers/aiHandlers';
import { MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES } from '../../src/utils/evidenceSizePolicy';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/ai/extract',
    maxBodyBytes: MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAiExtractEvidence({ authHeader, rawBody, clientIp }),
  });
