/**
 * The one web server, for loopback only: the built screen from `dist/` and the API routes. A request must name a
 * loopback or an allowed Host, an API request must not come from another origin, and paths are checked as sent,
 * before anything normalises them.
 */
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';

import type { RouteDescriptor } from '../src/generated/server/koreamonitor/korea/v1/service_server.ts';

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
/** The screen, the only page the build emits: `/` and `/dashboard` are this file and every other .html is a 404. */
const SCREEN = 'korea.html';
const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
const MAX_URL_LENGTH = 4_096;
const ANSWER_TIMEOUT_MS = 60_000;
const COMPRESS_OVER_BYTES = 1_024;

const brotli = promisify(brotliCompress);
const zip = promisify(gzip);

export interface ServerDeps {
  readonly distDir: string;
  readonly routes: readonly RouteDescriptor[];
  /** Extra Host values, comma separated (WM_PERSONAL_ALLOWED_HOSTS), for an HTTPS proxy in front. */
  readonly allowedHosts?: string | undefined;
  readonly answerTimeoutMs?: number;
  readonly log?: (line: string) => void;
}

function end(res: ServerResponse, status: number): void {
  res.writeHead(status);
  res.end();
}

/** The loopback address to bind for WM_PERSONAL_HOST; anything else is refused. */
export function bindHost(configured: string | undefined): string {
  const host = configured || '127.0.0.1';
  // localhost is resolved here so the listener never depends on DNS.
  if (host === '127.0.0.1' || host === 'localhost') return '127.0.0.1';
  if (host === '::1' || host === '[::1]') return '::1';
  throw new Error('WM_PERSONAL_HOST must be 127.0.0.1, localhost, or ::1');
}

export async function createHttpServer({ distDir, routes, allowedHosts = '', answerTimeoutMs = ANSWER_TIMEOUT_MS, log = (line) => console.error(line) }: ServerDeps): Promise<Server> {
  const root = await realpath(distDir);
  await stat(path.join(root, SCREEN));
  const extraHosts = new Set(allowedHosts.split(',').map((host) => host.trim()).filter(Boolean));

  async function answerApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(`http://127.0.0.1${req.url}`);
    const route = routes.find((entry) => entry.path === url.pathname);
    if (!route) return end(res, 404);
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(res, 405);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), answerTimeoutMs); });
    const answer = await Promise.race([route.handler(new Request(url)), late]).finally(() => clearTimeout(timer));
    if (!answer) return end(res, 502);
    let body: Buffer = Buffer.from(await answer.arrayBuffer());
    res.setHeader('Content-Type', answer.headers.get('content-type') ?? 'application/json');
    if (body.length > COMPRESS_OVER_BYTES) {
      res.setHeader('Vary', 'Accept-Encoding');
      const accepted = String(req.headers['accept-encoding'] ?? '');
      const encoding = accepted.includes('br') ? 'br' : accepted.includes('gzip') ? 'gzip' : '';
      if (encoding) {
        body = await (encoding === 'br' ? brotli(body) : zip(body));
        res.setHeader('Content-Encoding', encoding);
      }
    }
    res.writeHead(answer.status, { 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async function answerFile(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(res, 405);
    const isScreen = pathname === '/' || pathname === '/dashboard' || pathname === '/dashboard/';
    if (!isScreen && pathname !== `/${SCREEN}` && path.extname(pathname).toLowerCase() === '.html') return end(res, 404);
    let target: string;
    try {
      target = await realpath(path.join(root, isScreen ? SCREEN : pathname));
    } catch {
      return end(res, 404);
    }
    // A link inside dist/ must not lead out of it.
    const relative = path.relative(root, target);
    if (relative.startsWith('..') || path.isAbsolute(relative) || !(await stat(target)).isFile()) return end(res, 404);
    const body = await readFile(target);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] ?? 'application/octet-stream', 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const host = req.headers.host ?? '';
    const port = req.socket.localPort;
    const local = LOOPBACK_HOSTS.some((name) => host === `${name}:${port}` || (port === 80 && host === name));
    if (req.headersDistinct.host?.length !== 1 || (!local && !extraHosts.has(host))) return end(res, 403);
    const raw = req.url ?? '/';
    if (raw.length > MAX_URL_LENGTH) return end(res, 414);
    // Inspected before URL normalisation, so encoded separators and dot segments are seen.
    let pathname: string;
    try {
      pathname = decodeURIComponent(raw.split('?')[0] as string);
    } catch {
      return end(res, 400);
    }
    if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').some((part) => part.startsWith('.'))) {
      return end(res, 400);
    }
    if (!pathname.startsWith('/api/')) return answerFile(req, res, pathname);
    const origin = req.headers.origin;
    if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== new URL(`${local ? 'http' : 'https'}://${host}`).origin)) {
      return end(res, 403);
    }
    return answerApi(req, res);
  }

  const server = http.createServer((req, res) => {
    answer(req, res).catch((error: unknown) => {
      log(`[http] ${(error as Error)?.message ?? 'unknown error'}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  return server;
}
