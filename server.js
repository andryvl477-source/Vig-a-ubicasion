// VIGÍA · servidor de ubicación en vivo (sin dependencias)
const http = require('http');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const TTL = 12 * 36e5;            // cada sesión dura 12 horas
const sessions = new Map();       // se guarda en memoria: se pierde si el servidor se reinicia

const rnd = n => crypto.randomBytes(n).toString('base64url');
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, {
    'Content-Type': type + '; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'strict-origin'
  });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function read(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e4) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}
const page = id => `<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>VIGÍA · Ubicación en vivo</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body{margin:0;height:100%;font-family:sans-serif}#map{height:calc(100% - 64px)}#info{height:64px;padding:8px 12px;box-sizing:border-box}</style>
<div id="info">Esperando ubicación…</div><div id="map"></div>
<script>
const map = L.map('map').setView([23.6, -102.5], 5);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(map);
let marker, circle;
const info = document.getElementById('info');
async function tick() {
  try {
    const r = await fetch('/api/loc/${id}');
    if (r.status === 404) { info.textContent = 'Este enlace ya no está activo. Si es una emergencia, llama al 911.'; return; }
    const d = await r.json();
    if (d.pos) {
      const p = [d.pos.lat, d.pos.lon];
      if (!marker) { marker = L.marker(p).addTo(map); circle = L.circle(p, { radius: d.pos.acc || 0 }).addTo(map); map.setView(p, 16); }
      marker.setLatLng(p); circle.setLatLng(p).setRadius(d.pos.acc || 0); map.panTo(p);
      const s = Math.max(0, Math.round((d.now - d.pos.at) / 1000));
      info.textContent = (d.stopped ? '⏹ Dejó de compartir. Última posición' : '📡 ' + (d.name || 'En vivo')) + ' · hace ' + s + ' s';
    }
  } catch { info.textContent = 'Sin conexión, reintentando…'; }
  setTimeout(tick, 5000);
}
tick();
</script></html>`;

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method === 'POST' && path === '/api/start') {
    if (sessions.size > 500) return send(res, 429, { error: 'servidor lleno' });
    const body = await read(req), id = rnd(16), token = rnd(32);
    sessions.set(id, { token, name: String(body.name || '').slice(0, 60), ends: Date.now() + TTL, pos: null, stopped: false });
    return send(res, 200, { id, token });
  }
  const m = path.match(/^\/(api\/loc|api\/stop|t)\/([\w-]+)$/);
  if (!m) return send(res, 200, 'Servidor VIGÍA activo', 'text/plain');
  const [, route, id] = m, s = sessions.get(id);
  if (!s || Date.now() > s.ends) { sessions.delete(id); return send(res, 404, { error: 'no activo' }); }
  if (route === 't') return send(res, 200, page(id), 'text/html');
  if (route === 'api/loc' && req.method === 'GET') return send(res, 200, { name: s.name, pos: s.pos, stopped: s.stopped, now: Date.now() });
  if (req.headers.authorization !== 'Bearer ' + s.token) return send(res, 401, { error: 'no autorizado' });
  if (route === 'api/stop') { s.stopped = true; s.ends = Math.min(s.ends, Date.now() + 36e5); return send(res, 200, { ok: true }); }
  const b = await read(req), l = b.location || b;
  const lat = Number(l.latitude ?? l.lat), lon = Number(l.longitude ?? l.lon ?? l.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return send(res, 400, { error: 'sin coordenadas' });
  s.pos = { lat, lon, acc: Number(l.accuracy) || 0, at: Date.now() }; s.stopped = false;
  send(res, 200, { ok: true });
}).listen(PORT, () => console.log('VIGÍA en el puerto ' + PORT));
