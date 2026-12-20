import { Hono } from 'hono';
import type { ArticleChange } from '../../watch';
import type { WikiService } from '../services';
import type { ApiEnv } from '../types';

// api -------------------------------------------------------------------------

export function createWatchRoutes(wikiService: WikiService, watchHeartbeatMs: number): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.get('/', (c) => buildWatchStreamResponse(c.req.raw, wikiService, watchHeartbeatMs));

  return app;
}

// helpers ---------------------------------------------------------------------

function buildWatchStreamResponse(request: Request, wikiService: WikiService, watchHeartbeatMs: number): Response {
  const encoder = new TextEncoder();
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: () => void = () => {};

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    unsubscribe();
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const safeEnqueue = (chunk: Uint8Array) => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          cleanup();
        }
      };

      safeEnqueue(encoder.encode(': connected\n\n'));
      heartbeat = setInterval(() => safeEnqueue(encoder.encode(': ping\n\n')), watchHeartbeatMs);
      unsubscribe = wikiService.subscribeWatch((change: ArticleChange) =>
        safeEnqueue(encoder.encode(`data: ${JSON.stringify(change)}\n\n`)),
      );
      request.signal.addEventListener('abort', () => {
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
