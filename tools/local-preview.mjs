import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.HM_PREVIEW_PORT || 8767);
const mime = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const csp = "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.gstatic.com; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self'; object-src 'none'; base-uri 'self'; frame-src 'none'; form-action 'none'";
const server = http.createServer(async (request, response) => {
  const send = (status, text) => { response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Security-Policy': csp }); response.end(text); };
  if (!['GET', 'HEAD'].includes(request.method)) return send(405, '唯讀預覽伺服器');
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname); } catch { return send(400, '無效路徑'); }
  if (pathname === '/') { response.writeHead(302, { Location: '/admin.html' }); return response.end(); }
  if (pathname.split('/').some(segment => segment.startsWith('.')) || pathname.startsWith('/tools/') || pathname.startsWith('/tests/')) return send(404, '找不到檔案');
  const filename = path.resolve(root, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname));
  if (!filename.startsWith(root + path.sep) || !mime[path.extname(filename)]) return send(404, '找不到檔案');
  try {
    if (!(await stat(filename)).isFile()) return send(404, '找不到檔案');
    const body = await readFile(filename);
    response.writeHead(200, { 'Content-Type': mime[path.extname(filename)], 'Content-Security-Policy': csp, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch { send(404, '找不到檔案'); }
});
server.listen(port, '127.0.0.1', () => console.log(`離線後台預覽：http://127.0.0.1:${port}/admin.html（僅本機可連，外部連線受CSP阻擋）`));
