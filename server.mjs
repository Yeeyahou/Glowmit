import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, join, resolve, sep } from 'node:path';
import { loadHistory, HistoryError } from './server/history.mjs';
import { commitAuthor } from './server/github.mjs';
import { parseRepository } from './public/repository.js';

const publicRoot = fileURLToPath(new URL('./public', import.meta.url));
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};
let activeLoads = 0;

function reply(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function streamHistory(response, repo, signal) {
  if (activeLoads >= 4) {
    reply(response, 429, { message: 'Glowmit is busy. Try again in a moment.' });
    return;
  }
  activeLoads += 1;
  response.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'
  });
  const send = value => {
    if (!signal.aborted) response.write(JSON.stringify(value) + '\n');
  };
  try {
    const data = await loadHistory(repo, signal, stage => send({ stage }));
    send({ data });
  } catch (error) {
    if (!signal.aborted) {
      if (!(error instanceof HistoryError)) console.error('Glowmit history failed:', error.code ?? error.name);
      send({
        error: error instanceof HistoryError ? error.code : 'network',
        message: error instanceof HistoryError ? error.message : 'Could not load the repository. Try again.'
      });
    }
  } finally {
    activeLoads -= 1;
    if (!signal.aborted) response.end();
  }
}

async function handle(request, response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Content-Security-Policy', [
    "default-src 'self'", "base-uri 'none'", "object-src 'none'",
    "img-src 'self' https://avatars.githubusercontent.com https://github.com"
  ].join('; '));

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    reply(response, 405, { message: 'Request method not supported.' });
    return;
  }

  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/api/history' || url.pathname === '/api/author') {
    const controller = new AbortController();
    response.on('close', () => { if (!response.writableEnded) controller.abort(); });
    const repo = parseRepository(url.searchParams.get('url') || '');
    if (!repo) {
      reply(response, 400, { message: 'Enter a link to a public GitHub repository.' });
      return;
    }
    if (request.method === 'HEAD') {
      reply(response, 405, { message: 'Request method not supported.' });
      return;
    }
    if (url.pathname === '/api/history') await streamHistory(response, repo, controller.signal);
    else reply(response, 200, await commitAuthor(repo, url.searchParams.get('sha'), controller.signal));
    return;
  }

  const requested = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const file = resolve(join(publicRoot, requested));
  if (!file.startsWith(publicRoot + sep) || !mime[extname(file)]) {
    reply(response, 404, { message: 'Page not found.' });
    return;
  }
  try {
    const content = await readFile(file);
    response.writeHead(200, {
      'Content-Type': mime[extname(file)],
      'Cache-Control': 'no-cache'
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch {
    reply(response, 404, { message: 'Page not found.' });
  }
}

export default async function handleRequest(request, response) {
  try {
    await handle(request, response);
  } catch (error) {
    if (response.destroyed) return;
    if (response.headersSent) response.end();
    else reply(response, error instanceof URIError ? 400 : 500, { message: 'Could not process the request.' });
  }
}

export function createGlowmitServer() {
  return createServer(handleRequest);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '127.0.0.1';
  createGlowmitServer().listen(port, host, () => console.log('Glowmit · http://' + host + ':' + port));
}
