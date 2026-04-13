import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { adminClient } from '../lib/supabase.js';
import { sendResponse } from '../lib/response.js';

type AuthenticatedRequest = FastifyRequest & {
  currentUser: {
    authUserId: string;
    email: string;
    profile: {
      id: string;
      username: string;
      email: string;
      is_superuser: boolean;
    };
  };
};

async function getTicketGroupId(ticketId: string) {
  const { data, error } = await adminClient.from('tickets').select('group_id').eq('id', ticketId).single();
  if (error || !data) {
    throw new Error('Ticket not found');
  }
  return data.group_id as string;
}

async function writeHistory(ticketId: string, actorId: string, message: string) {
  await adminClient.from('ticket_history').insert({
    ticket_id: ticketId,
    actor_id: actorId,
    message,
  });
}

export async function registerTicketRoutes(app: FastifyInstance) {
  app.get('/api/tickets', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const query = request.query as { groupId?: string; status?: string; assigneeId?: string };

    let dbQuery = adminClient
      .from('tickets')
      .select('id, group_id, title, description, status, priority, assignee_id, creator_id, due_date, created_at, updated_at')
      .order('created_at', { ascending: false });

    if (query.groupId) {
      dbQuery = dbQuery.eq('group_id', query.groupId);
    }
    if (query.status) {
      dbQuery = dbQuery.eq('status', query.status);
    }
    if (query.assigneeId) {
      dbQuery = dbQuery.eq('assignee_id', query.assigneeId);
    }

    const { data, error } = await dbQuery;
    if (error) {
      return sendResponse(reply, 500, 'TICKETS_LIST_ERROR', { message: error.message });
    }

    return sendResponse(reply, 200, 'TICKETS_LIST', { tickets: data });
  });

  app.get('/api/tickets/:ticketId', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const { ticketId } = request.params as { ticketId: string };
    const { data, error } = await adminClient
      .from('tickets')
      .select('id, group_id, title, description, status, priority, assignee_id, creator_id, due_date, created_at, updated_at')
      .eq('id', ticketId)
      .single();

    if (error || !data) {
      return sendResponse(reply, 404, 'TICKETS_GET_NOT_FOUND', { message: 'Ticket no encontrado' });
    }

    return sendResponse(reply, 200, 'TICKETS_GET', { ticket: data });
  });

  app.post('/api/tickets', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const body = request.body as {
      groupId: string;
      title: string;
      description?: string;
      priority?: 'Alta' | 'Media' | 'Baja';
      assigneeId?: string | null;
      dueDate?: string | null;
    };

    const { data, error } = await adminClient
      .from('tickets')
      .insert({
        group_id: body.groupId,
        title: body.title,
        description: body.description ?? '',
        priority: body.priority ?? 'Media',
        assignee_id: body.assigneeId ?? null,
        creator_id: request.currentUser.profile.id,
        due_date: body.dueDate ?? null,
      })
      .select('id, group_id, title, description, status, priority, assignee_id, creator_id, due_date, created_at, updated_at')
      .single();

    if (error || !data) {
      return sendResponse(reply, 400, 'TICKETS_CREATE_ERROR', { message: error?.message ?? 'No se pudo crear el ticket' });
    }

    await writeHistory(data.id, request.currentUser.profile.id, 'Ticket creado');
    return sendResponse(reply, 201, 'TICKETS_CREATE', { ticket: data });
  });

  app.patch('/api/tickets/:ticketId', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const { ticketId } = request.params as { ticketId: string };
    const body = request.body as {
      title?: string;
      description?: string;
      status?: 'Pendiente' | 'En progreso' | 'Revision' | 'Hecho' | 'Bloqueado';
      priority?: 'Alta' | 'Media' | 'Baja';
      assigneeId?: string | null;
      dueDate?: string | null;
    };

    const { data, error } = await adminClient
      .from('tickets')
      .update({
        title: body.title,
        description: body.description,
        status: body.status,
        priority: body.priority,
        assignee_id: body.assigneeId,
        due_date: body.dueDate,
      })
      .eq('id', ticketId)
      .select('id, group_id, title, description, status, priority, assignee_id, creator_id, due_date, created_at, updated_at')
      .single();

    if (error || !data) {
      return sendResponse(reply, 404, 'TICKETS_UPDATE_NOT_FOUND', { message: 'Ticket no encontrado' });
    }

    await writeHistory(ticketId, request.currentUser.profile.id, 'Ticket actualizado');
    return sendResponse(reply, 200, 'TICKETS_UPDATE', { ticket: data });
  });

  app.patch('/api/tickets/:ticketId/state', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const { ticketId } = request.params as { ticketId: string };
    const body = request.body as { status: 'Pendiente' | 'En progreso' | 'Revision' | 'Hecho' | 'Bloqueado' };

    const { data, error } = await adminClient
      .from('tickets')
      .update({ status: body.status })
      .eq('id', ticketId)
      .select('id, group_id, title, description, status, priority, assignee_id, creator_id, due_date, created_at, updated_at')
      .single();

    if (error || !data) {
      return sendResponse(reply, 404, 'TICKETS_STATE_NOT_FOUND', { message: 'Ticket no encontrado' });
    }

    await writeHistory(ticketId, request.currentUser.profile.id, `Estado cambiado a ${body.status}`);
    return sendResponse(reply, 200, 'TICKETS_STATE_UPDATE', { ticket: data });
  });

  app.delete('/api/tickets/:ticketId', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const { ticketId } = request.params as { ticketId: string };
    const existingGroupId = await getTicketGroupId(ticketId).catch(() => null);
    if (!existingGroupId) {
      return sendResponse(reply, 404, 'TICKETS_DELETE_NOT_FOUND', { message: 'Ticket no encontrado' });
    }

    const { error } = await adminClient.from('tickets').delete().eq('id', ticketId);
    if (error) {
      return sendResponse(reply, 400, 'TICKETS_DELETE_ERROR', { message: error.message });
    }

    return sendResponse(reply, 200, 'TICKETS_DELETE', { success: true });
  });

  app.get('/api/tickets/:ticketId/comments', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const { ticketId } = request.params as { ticketId: string };
    const { data, error } = await adminClient
      .from('ticket_comments')
      .select('id, ticket_id, author_id, message, created_at')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true });

    if (error) {
      return sendResponse(reply, 500, 'TICKETS_COMMENTS_LIST_ERROR', { message: error.message });
    }

    return sendResponse(reply, 200, 'TICKETS_COMMENTS_LIST', { comments: data });
  });

  app.get('/api/tickets/:ticketId/history', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const { ticketId } = request.params as { ticketId: string };
    const { data, error } = await adminClient
      .from('ticket_history')
      .select('id, ticket_id, actor_id, message, created_at')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true });

    if (error) {
      return sendResponse(reply, 500, 'TICKETS_HISTORY_LIST_ERROR', { message: error.message });
    }

    return sendResponse(reply, 200, 'TICKETS_HISTORY_LIST', { history: data });
  });

  app.post('/api/tickets/:ticketId/comments', async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const { ticketId } = request.params as { ticketId: string };
    const body = request.body as { message: string };

    const { data, error } = await adminClient
      .from('ticket_comments')
      .insert({
        ticket_id: ticketId,
        author_id: request.currentUser.profile.id,
        message: body.message,
      })
      .select('id, ticket_id, author_id, message, created_at')
      .single();

    if (error || !data) {
      return sendResponse(reply, 400, 'TICKETS_COMMENT_CREATE_ERROR', { message: error?.message ?? 'No se pudo crear el comentario' });
    }

    await writeHistory(ticketId, request.currentUser.profile.id, 'Comentario agregado');
    return sendResponse(reply, 201, 'TICKETS_COMMENT_CREATE', { comment: data });
  });
}
