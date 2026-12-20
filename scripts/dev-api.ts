/**
 * Dev-only bridge for Vercel serverless functions.
 *
 * `vercel dev` needs symlink support that Windows often lacks (EPERM), so this
 * script imports the real function handler from api/recommendations.ts and
 * serves it over node:http. vite.config.ts proxies /api to it during `pnpm dev`.
 *
 * Usage: pnpm dev:api
 * Port:  VITE_API_DEV_PORT (default 3001)
 */
import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The function reads process.env at import time (loadConfig), so .env must be
// loaded before the handler is imported. Values are never printed.
const envFile = path.join(repoRoot, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

interface VercelLikeRequest extends IncomingMessage {
  query: Record<string, string | string[]>;
  body?: unknown;
}

function parseQuery(url: URL): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of url.searchParams) {
    const existing = query[key];
    if (existing === undefined) query[key] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else query[key] = [existing, value];
  }
  return query;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  if (chunks.length === 0) return undefined;
  const raw = Buffer.concat(chunks).toString('utf8');
  const contentType = req.headers['content-type'] ?? '';
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  }
  return raw;
}

const requestedPort = Number(process.env.VITE_API_DEV_PORT ?? 3001);
const port = Number.isInteger(requestedPort) && requestedPort > 0 ? requestedPort : 3001;
const host = '127.0.0.1';

// Imported dynamically because the handlers capture config from process.env at load.
const { default: recommendationsHandler } = await import('../api/recommendations.js');
const { default: runtimeConfigHandler } = await import('../api/runtime-config.js');

const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  void (async () => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    res.on('finish', () => {
      console.log(`[dev-api] ${req.method ?? 'GET'} ${url.pathname} -> ${res.statusCode}`);
    });

    const vercelReq = req as VercelLikeRequest;
    vercelReq.query = parseQuery(url);
    vercelReq.body = await readBody(req);

    const isRuntimeConfig =
      url.pathname === '/api/runtime-config' || url.pathname === '/api/runtime-config.js';
    const handler = isRuntimeConfig
      ? runtimeConfigHandler
      : url.pathname === '/api/recommendations'
        ? recommendationsHandler
        : null;
    if (!handler) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'not_found', path: url.pathname }));
      return;
    }

    try {
      await handler(vercelReq, res);
    } catch (error) {
      console.error(`[dev-api] handler failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'dev_api_bridge_error' }));
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  })();
});

server.on('error', (error) => {
  console.error(`[dev-api] server error: ${error.message}`);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.log(`[dev-api] Vercel function bridge listening on http://${host}:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
