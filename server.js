'use strict';
// Local / generic Node server: serves the static app and the two API routes.
// Vercel uses api/token.js + api/control.js instead (same core).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { config, mintToken, control } = require('./core.js');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

  try {
    if (p === '/api/health') return send(res, 200, { ok: true });

    if (p === '/api/config') {
      const c = config();
      return send(res, 200, { wsUrl: c.url });
    }

    if (p === '/api/token') {
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const body = await readBody(req);
      const out = await mintToken(body, config());
      return send(res, out.status, out.json);
    }

    if (p === '/api/control') {
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const body = await readBody(req);
      const out = await control(body, req, config());
      return send(res, out.status, out.json);
    }

    // static files
    let rel = p === '/' ? '/index.html' : p;
    if (rel.includes('..')) return send(res, 400, { error: 'bad path' });
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      return send(res, 404, { error: 'not found' });
    }
    const ext = path.extname(file);
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    send(res, 500, { error: e.message || 'server error' });
  }
});

server.listen(PORT, () => console.log(`live-class listening on http://localhost:${PORT}`));
