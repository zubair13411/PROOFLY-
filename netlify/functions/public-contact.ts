import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handlePublicContactSubmission } from '../../src/server/handlers/contactHandler';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/public/contact',
    maxBodyBytes: 32_768,
    handler: ({ rawBody, clientIp }) =>
      handlePublicContactSubmission({ rawBody, clientIp }),
  });
