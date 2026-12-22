// The built page and its files, from dist/: compressed once and kept, hashed assets cached for good,
// everything else revalidated, and Dashboard's values put into the page.

import { createReadStream } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt']);
const MAX_COMPRESSED = 8 * 1024 * 1024;

const compress = (raw, encoding) => (encoding === 'br' ? zlib.brotliCompressSync(raw) : encoding === 'gzip' ? zlib.gzipSync(raw) : raw);

/**
 * @param {{ dist: string, config: { etag(): string, inject(html: string): string } }} options
 *   dist    the built page's folder, absolute
 *   config  Dashboard's values (Folio's config-server)
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createStatic({ dist, config }) {
  const index = path.join(dist, 'index.html');
  const compressed = new Map();

  // The page carries the values, so its bodies are kept for the current values only.
  let pages = { etag: '', bodies: new Map() };
  async function page(entry, encoding) {
    if (pages.etag !== config.etag()) pages = { etag: config.etag(), bodies: new Map() };
    const { bodies } = pages;
    const key = `${entry.mtime.getTime()}:${encoding ?? 'identity'}`;
    let body = bodies.get(key);
    if (!body) {
      const html = await readFile(entry.file, 'utf8');
      body = compress(Buffer.from(config.inject(html)), encoding);
      bodies.set(key, body);
    }
    return body;
  }

  async function resolveFile(pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    const file = path.join(dist, path.normalize(decoded));
    if (file !== dist && !file.startsWith(dist + path.sep)) return null;
    try {
      const info = await stat(file);
      if (info.isFile()) return { file, size: info.size, mtime: info.mtime };
    } catch {}
    return null;
  }

  return async function serveStatic(req, res) {
    const { pathname } = new URL(req.url, 'http://localhost');
    let entry = await resolveFile(pathname);
    // The page is one document: / serves it, and so does any path without a file extension (an
    // old bookmark, a typo). A missing file with an extension stays a 404, so an old /assets/
    // name after a deploy never gets the HTML.
    if (!entry && !path.extname(pathname)) entry = await resolveFile('/index.html');
    if (!entry) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }

    const ext = path.extname(entry.file);
    const headers = {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'last-modified': entry.mtime.toUTCString(),
    };

    const accept = req.headers['accept-encoding'] ?? '';
    const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;

    // The page carries Dashboard's values (#ewo-config, a data block the CSP allows).
    if (entry.file === index) {
      const body = await page(entry, encoding);
      res.writeHead(200, { ...headers, 'content-length': body.length, vary: 'accept-encoding', ...(encoding && { 'content-encoding': encoding }) });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (encoding && COMPRESSIBLE.has(ext) && entry.size < MAX_COMPRESSED) {
      const key = `${entry.file}:${entry.mtime.getTime()}:${encoding}`;
      let body = compressed.get(key);
      if (!body) {
        body = compress(await readFile(entry.file), encoding);
        compressed.set(key, body);
      }
      res.writeHead(200, { ...headers, 'content-encoding': encoding, 'content-length': body.length, vary: 'accept-encoding' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    res.writeHead(200, { ...headers, 'content-length': entry.size });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(entry.file).pipe(res);
  };
}
