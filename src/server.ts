import Fastify from 'fastify';
import { env } from './lib/env.js';
import { sendResponse } from './lib/response.js';
import { getCurrentUserFromAccessToken } from './lib/supabase.js';
import { registerTicketRoutes } from './routes/tickets.js';

declare module 'fastify' {
  interface FastifyRequest {
    currentUser: Awaited<ReturnType<typeof getCurrentUserFromAccessToken>>;
  }
}

async function bootstrap() {
  const app = Fastify({ logger: true });

  app.addHook('preHandler', async (request, reply) => {
    if (request.url === '/health') {
      return;
    }

    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) {
      return sendResponse(reply, 401, 'AUTH_HEADER_INVALID', { message: 'Missing Authorization header' });
    }

    const token = authorization.slice('Bearer '.length).trim();
    try {
      request.currentUser = await getCurrentUserFromAccessToken(token);
    } catch {
      return sendResponse(reply, 401, 'AUTH_TOKEN_INVALID', { message: 'Invalid or expired token' });
    }
  });

  app.get('/health', async (_request, reply) => {
    return sendResponse(reply, 200, 'HEALTH_OK', { service: 'ticketsAPI', status: 'ok' });
  });

  await registerTicketRoutes(app);
  await app.listen({ port: env.port, host: '127.0.0.1' });
}

bootstrap().catch(error => {
  console.error(error);
  process.exit(1);
});
