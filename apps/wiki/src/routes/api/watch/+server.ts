import { subscribe, type ArticleChange } from '$lib/server/watch';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request }) => {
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
      heartbeat = setInterval(() => safeEnqueue(encoder.encode(': ping\n\n')), 25_000);
      unsubscribe = subscribe((c: ArticleChange) => safeEnqueue(encoder.encode(`data: ${JSON.stringify(c)}\n\n`)));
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
};
