import type { Request, Response } from 'express';
import { z } from 'zod';
import type {
  AskResponse,
  ConversationResponse,
  ListConversationsResponse,
  ShareConversationResponse,
  SharedConversationResponse,
} from '@decodr/types';
import { conversationService } from '../services/conversationService.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

const AskBodySchema = z.object({
  conversationId: z.string().min(1).optional(),
  question: z
    .string()
    .min(3, 'Question is too short')
    .max(4000, 'That question is too long. Keep it under 4,000 characters.'),
});

/** Gap between SSE keep-alive comments; under common 30–60s proxy idle timeouts. */
const HEARTBEAT_MS = 15_000;

const RenameBodySchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty').max(120, 'Title is too long'),
});

function requireParam(req: Request, name: string): string {
  const value = req.params[name];
  if (!value) throw AppError.badRequest(`Missing ${name}`);
  return value;
}

export const conversationController = {
  async list(req: Request, res: Response): Promise<void> {
    const conversations = await conversationService.list(requireParam(req, 'id'));
    const body: ListConversationsResponse = { conversations };
    res.json(body);
  },

  async detail(req: Request, res: Response): Promise<void> {
    const conversation = await conversationService.get(
      requireParam(req, 'id'),
      requireParam(req, 'cid'),
    );
    const body: ConversationResponse = { conversation };
    res.json(body);
  },

  /** Streams the answer over Server-Sent Events. */
  async askStream(req: Request, res: Response): Promise<void> {
    const { conversationId, question } = AskBodySchema.parse(req.body);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const send = (event: string, data: unknown): void => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    let aborted = false;
    const controller = new AbortController();
    res.on('close', () => {
      if (aborted || res.writableEnded) return;
      aborted = true;
      controller.abort();
      logger.info('Explain stopped by the reader — upstream request cancelled');
    });

    const heartbeat = setInterval(() => {
      if (!aborted && !res.writableEnded) res.write(': ping\n\n');
    }, HEARTBEAT_MS);

    try {
      const result = await conversationService.ask({
        repositoryId: requireParam(req, 'id'),
        ...(conversationId ? { conversationId } : {}),
        question,
        signal: controller.signal,
        stream: {
          onConversation: (id) => {
            if (!aborted) send('conversation', { id });
          },
          onStart: (intent) => {
            if (!aborted) send('start', { intent });
          },
          onContext: (paths) => {
            if (!aborted) send('context', { paths });
          },
          onDelta: (text) => {
            if (!aborted) send('delta', { text });
          },
          onFiles: (paths) => {
            if (!aborted) send('files', { paths });
          },
          onReset: () => {
            if (!aborted) send('reset', {});
          },
        },
      });
      if (!aborted) send('done', result);
    } catch (err) {
      if (aborted) return;
      const message =
        err instanceof AppError ? err.message : 'Something went wrong generating the explanation.';
      send('error', { message });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  },

  async rename(req: Request, res: Response): Promise<void> {
    const { title } = RenameBodySchema.parse(req.body);
    await conversationService.rename(
      requireParam(req, 'id'),
      requireParam(req, 'cid'),
      title,
    );
    res.status(204).end();
  },

  async ask(req: Request, res: Response): Promise<void> {
    const { conversationId, question } = AskBodySchema.parse(req.body);
    const body: AskResponse = await conversationService.ask({
      repositoryId: requireParam(req, 'id'),
      ...(conversationId ? { conversationId } : {}),
      question,
    });
    res.status(201).json(body);
  },

  async remove(req: Request, res: Response): Promise<void> {
    await conversationService.remove(requireParam(req, 'id'), requireParam(req, 'cid'));
    res.status(204).send();
  },

  /** Rates an answer: useful, not useful, or back to unrated. */
  async rate(req: Request, res: Response): Promise<void> {
    const { feedback, note } = FeedbackBodySchema.parse(req.body);
    await conversationService.rateMessage(
      requireParam(req, 'id'),
      requireParam(req, 'cid'),
      requireParam(req, 'mid'),
      feedback,
      note?.trim() ? note.trim() : null,
    );
    res.status(204).send();
  },

  /** Rewinds the thread to just before a message, deleting it and everything after. */
  async rewind(req: Request, res: Response): Promise<void> {
    await conversationService.rewindTo(
      requireParam(req, 'id'),
      requireParam(req, 'cid'),
      requireParam(req, 'mid'),
    );
    res.status(204).send();
  },

  async share(req: Request, res: Response): Promise<void> {
    const shareToken = await conversationService.share(
      requireParam(req, 'id'),
      requireParam(req, 'cid'),
    );
    const body: ShareConversationResponse = { shareToken };
    res.status(201).json(body);
  },

  async unshare(req: Request, res: Response): Promise<void> {
    await conversationService.unshare(requireParam(req, 'id'), requireParam(req, 'cid'));
    const body: ShareConversationResponse = { shareToken: null };
    res.json(body);
  },

  /** Reads a shared thread. The one conversation route with no session. */
  async shared(req: Request, res: Response): Promise<void> {
    const body: SharedConversationResponse = await conversationService.getShared(
      requireParam(req, 'token'),
    );
    res.json(body);
  },
};

const FeedbackBodySchema = z.object({
  feedback: z.union([z.literal(1), z.literal(-1), z.null()]),
  note: z.string().max(500).optional(),
});
