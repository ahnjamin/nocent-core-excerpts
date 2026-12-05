// 게임 호스트: {게임id}.games.localhost:3100 에서 그 게임 파일만 뿌린다. DB 는 안 본다 (폴더가 곧 권한).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { isGameHidden } from '../src/lib/storage';
import { isImage, locateGameFile, servablePath } from '../src/lib/gamefile';
import { GAME_HOST, HOST_PORT, SITE_ORIGIN } from '../src/lib/config';

const SDK = fs.readFileSync(path.join(import.meta.dirname, 'sdk-v1.js'), 'utf8').replace('__SITE_ORIGIN__', SITE_ORIGIN);
const HOST_NAME = GAME_HOST.split(':')[0];

const server = http.createServer((req, res) => {
  // 무엇이 터져도 프로세스는 살아 있게 (한 요청으로 모든 게임이 내려가지 않게)
  serve(req, res).catch(e => { console.error('host', e); if (!res.headersSent) notFound(res); else res.destroy(); });
});

async function serve(req: http.IncomingMessage, res: http.ServerResponse) {
  const host = (req.headers.host ?? '').split(':')[0].toLowerCase();
  const url = new URL(req.url ?? '/', 'http://x');
  // 망가진 % 인코딩은 서버를 죽이지 말고 없는 파일로
  let pathname: string;
  try { pathname = decodeURIComponent(url.pathname); } catch { return notFound(res); }
  // 널 문자는 fs 를 터뜨린다. ../ 는 정리한 뒤에 검사한다 (..%2F 로 _orig·_hidden 을 엿보지 못하게)
  if (pathname.includes('\0')) return notFound(res);
  pathname = path.posix.normalize(pathname);
  // 다른 사이트가 게임을 퍼가서 SDK 를 악용하지 못하게
  res.setHeader('Content-Security-Policy', `frame-ancestors ${SITE_ORIGIN}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (pathname === '/sdk/v1.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' });
    return res.end(SDK);
  }
  const gameId = host.endsWith('.' + HOST_NAME) ? host.slice(0, -HOST_NAME.length - 1) : '';
  // /v/{버전}/... 또는 /_thumb/... 만
  if (!gameId || !servablePath(pathname)) return notFound(res);
  // 운영자·주인이 숨긴 게임은 파일 주소를 알아도 안 열린다. 그림만은 둔다: 썸네일이 '내 게임'·운영자 화면에 보여야 하고, 그림만으로는 게임이 안 돌아간다
  if (isGameHidden(gameId) && !isImage(pathname)) return notFound(res);
  const found = await locateGameFile(gameId, pathname);
  if (!found) return notFound(res);
  res.writeHead(200, { 'Content-Type': found.type, 'Content-Length': found.size, 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(found.file).on('error', () => res.destroy()).pipe(res);
}

function notFound(res: http.ServerResponse) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('없는 파일이에요');
}

// 바깥에서는 Caddy 로만 들어온다 (3100 을 직접 두드려 Cloudflare 를 건너뛰지 못하게)
const BIND = process.env.HOST_BIND ?? '127.0.0.1';
server.listen(HOST_PORT, BIND, () => console.log(`게임 호스트: *.${GAME_HOST} (포트 ${HOST_PORT})`));
