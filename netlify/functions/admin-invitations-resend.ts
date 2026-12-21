import { dispatchNetlifyFunction, type NetlifyEventLike } from '../../src/server/netlifyAdapter';
import { handleAdminResendInvitation } from '../../src/server/handlers/adminHandlers';

export const handler = (event: NetlifyEventLike) =>
  dispatchNetlifyFunction(event, {
    allowedMethod: 'POST',
    routeKey: '/api/admin/invitations/resend',
    handler: ({ authHeader, rawBody, clientIp }) =>
      handleAdminResendInvitation({ authHeader, rawBody, clientIp }),
  });
