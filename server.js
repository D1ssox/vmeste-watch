const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const UPLOADS = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const rooms = new Map();

function getRoom(id) {
  if (!rooms.has(id)) rooms.set(id, { media: null, playing: false, time: 0, updatedAt: Date.now(), chat: [], clients: new Set() });
  return rooms.get(id);
}
function snapshot(r) {
  return { media: r.media, playing: r.playing, time: r.time + (r.playing ? (Date.now() - r.updatedAt) / 1000 : 0), chat: r.chat.slice(-100) };
}
function sse(res, event, data) { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }
function broadcast(r, event, data) { for (const client of r.clients) sse(client, event, data); }
function reply(res, status, data) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); }
function readJson(req) { return new Promise((resolve, reject) => { let raw = ''; req.on('data', c => { raw += c; if (raw.length > 1e6) reject(new Error('Слишком большой запрос')); }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (e) { reject(e); } }); }); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname.split('/').filter(Boolean);
  try {
    if (p[0] === 'api' && p[1] === 'rooms' && p[2]) {
      const id = p[2].replace(/[^\w-]/g, '').slice(0, 48);
      const room = getRoom(id);
      if (p[3] === 'events' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        room.clients.add(res); sse(res, 'state', snapshot(room));
        const ping = setInterval(() => res.write(': ping\n\n'), 20000);
        req.on('close', () => { clearInterval(ping); room.clients.delete(res); });
        return;
      }
      if (p[3] === 'sync' && req.method === 'POST') {
        const data = await readJson(req);
        if (data.action === 'media') room.media = data.media;
        if (Number.isFinite(data.time)) room.time = Math.max(0, data.time);
        if (typeof data.playing === 'boolean') room.playing = data.playing;
        room.updatedAt = Date.now();
        broadcast(room, 'sync', { ...snapshot(room), sender: data.sender });
        return reply(res, 200, { ok: true });
      }
      if (p[3] === 'chat' && req.method === 'POST') {
        const data = await readJson(req);
        const message = { id: crypto.randomUUID(), name: String(data.name || 'Гость').slice(0, 24), text: String(data.text || '').trim().slice(0, 500), at: Date.now() };
        if (message.text) { room.chat.push(message); room.chat = room.chat.slice(-100); broadcast(room, 'chat', message); }
        return reply(res, 201, message);
      }
    }
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      const original = decodeURIComponent(req.headers['x-file-name'] || '');
      const ext = path.extname(original).toLowerCase();
      if (!['.mp4', '.webm', '.ogg', '.mov', '.m4v'].includes(ext)) return reply(res, 415, { error: 'Поддерживаются MP4, WebM, OGG, MOV и M4V' });
      const name = `${crypto.randomUUID()}${ext}`;
      const target = path.join(UPLOADS, name);
      let size = 0, stopped = false;
      const output = fs.createWriteStream(target);
      req.on('data', chunk => { size += chunk.length; if (size > 1024 ** 3 && !stopped) { stopped = true; req.destroy(); output.destroy(); fs.rm(target, { force: true }, () => {}); } });
      req.pipe(output);
      output.on('finish', () => { if (!stopped) reply(res, 201, { url: `/uploads/${name}` }); });
      return;
    }
    let file = p[0] === 'uploads' && p[1] ? path.join(UPLOADS, path.basename(p[1])) : path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname);
    const allowed = file.startsWith(PUBLIC) || file.startsWith(UPLOADS);
    if (!allowed) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
    const types = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mp4':'video/mp4', '.webm':'video/webm', '.ogg':'video/ogg', '.mov':'video/quicktime', '.m4v':'video/mp4' };
    const stat = fs.statSync(file), ext = path.extname(file), range = req.headers.range;
    if (range && file.startsWith(UPLOADS)) {
      const [a, b] = range.replace('bytes=', '').split('-'), start = Number(a), end = b ? Number(b) : stat.size - 1;
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': types[ext] || 'application/octet-stream' });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { if (!res.headersSent) reply(res, 400, { error: e.message }); }
});

server.listen(PORT, () => console.log(`ВМЕСТЕ запущен: http://localhost:${PORT}`));
