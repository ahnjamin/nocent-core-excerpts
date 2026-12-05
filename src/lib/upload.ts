// 업로드 검사 + 풀기 (설계 3.1). zip 을 두 번 읽는다: 1) 목차만 보고 거절할지 정하고 2) 통과하면 푼다.
import yauzl from 'yauzl';
import fs from 'node:fs/promises';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { UPLOAD_LIMITS } from './config';
import { writeCapped } from './storage';
import { pickRoot } from './intake/shape';

export type Limits = typeof UPLOAD_LIMITS;
export type UploadResult =
  | { ok: true; fileCount: number; totalBytes: number; skipped: string[]; notes: string[]; gameJson: unknown; build?: boolean }
  | { ok: false; error: string };

const SHRINK = ' 음원은 mp3 로, 이미지는 webp 로 바꾸면 크게 줄어요.';
const HIDDEN_DIRS = new Set(['.git', 'node_modules', '__MACOSX']);
const isHidden = (p: string) => p.split('/').some(s => HIDDEN_DIRS.has(s)) || /(^|\/)(\.env(\..*)?|\.DS_Store|Thumbs\.db)$/.test(p);

const openZip = (file: string) => new Promise<yauzl.ZipFile>((res, rej) =>
  yauzl.open(file, { lazyEntries: true, autoClose: false, decodeStrings: false, validateEntrySizes: true }, (e, z) => (e ? rej(e) : res(z!))));

/**
 * 목차 읽기. 빼고 저장할 것(node_modules·.git 등)과 폴더 항목은 세지 않고 기억만 안 한다.
 * 세는 항목이 max 를 넘거나 전체 항목이 아주 많으면(rawMax) 더 읽지 않고 거절 (목차만으로 메모리를 채우지 못하게)
 */
function readEntries(zip: yauzl.ZipFile, max: number, rawMax = 200_000) {
  return new Promise<{ list: yauzl.Entry[]; skipped: string[] }>((res, rej) => {
    const list: yauzl.Entry[] = [], skipped: string[] = [];
    let raw = 0, counted = 0;
    zip.on('entry', (e: yauzl.Entry) => {
      if (++raw > rawMax) { zip.close(); return rej(new Error('too many')); }
      const name = (e.fileName as unknown as Buffer).toString('utf8');
      if (!badPath(name) && !name.endsWith('/') && isHidden(name)) { if (skipped.length < 50) skipped.push(name); return zip.readEntry(); }
      if (!name.endsWith('/') && ++counted > max) { zip.close(); return rej(new Error('too many')); }
      list.push(e); zip.readEntry();
    });
    zip.on('end', () => res({ list, skipped }));
    zip.on('error', rej);
    zip.readEntry();
  });
}

/** 경로 이름이 안전한지. 문제 있으면 이유를 돌려준다 */
function badPath(name: string) {
  if (name.includes('\\')) return '역슬래시가 든 경로';
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return '절대경로';
  if (name.split('/').includes('..')) return '../ 경로';
  if (/[\x00-\x1f]/.test(name)) return '이상한 글자가 든 경로';
  return null;
}

export async function unpackUpload(src: string, fileName: string, dest: string, limits: Limits = UPLOAD_LIMITS, hint = '', allowBuild = false): Promise<UploadResult> {
  const { size } = await fs.stat(src);
  if (size > limits.zipBytes) return { ok: false, error: `파일이 ${mb(limits.zipBytes)} 보다 커요.` + SHRINK };

  if (/\.html?$/i.test(fileName)) {
    await fs.mkdir(dest, { recursive: true });
    await fs.copyFile(src, path.join(dest, 'index.html'));
    return { ok: true, fileCount: 1, totalBytes: size, skipped: [], notes: [], gameJson: null };
  }

  let zip: yauzl.ZipFile;
  let entries: yauzl.Entry[], hiddenSkipped: string[];
  try {
    zip = await openZip(src);
    ({ list: entries, skipped: hiddenSkipped } = await readEntries(zip, limits.files * 2));
  } catch (e) {
    if ((e as Error).message === 'too many') return { ok: false, error: `파일이 너무 많아요. ${limits.files}개까지 올릴 수 있어요.` };
    return { ok: false, error: 'zip 파일을 읽을 수 없어요. 망가졌거나 zip 이 아니에요.' };
  }

  const files: { e: yauzl.Entry; name: string }[] = [];
  const skipped: string[] = [...hiddenSkipped];
  for (const e of entries) {
    const name = (e.fileName as unknown as Buffer).toString('utf8');
    const bad = badPath(name);
    if (bad) return { ok: false, error: `허용하지 않는 ${bad}가 있어요: ${name}` };
    const mode = (e.externalFileAttributes >>> 16) & 0o170000;
    if (mode === 0o120000) return { ok: false, error: `심볼릭 링크는 올릴 수 없어요: ${name}` };
    if (e.generalPurposeBitFlag & 0x1) return { ok: false, error: `암호 걸린 zip 은 올릴 수 없어요: ${name}` };
    if (name.endsWith('/')) continue;
    if (isHidden(name)) { skipped.push(name); continue; }
    files.push({ e, name });
  }

  if (files.length === 0) return { ok: false, error: '빈 zip 이에요.' };
  // index.html 을 읽기 전에 전체 양부터 본다. 안쪽 폴더만 고르는 경우를 위해 한도의 2배까지는 봐준다 (고른 뒤에 정확히 다시 잰다)
  if (files.length > limits.files * 2) { zip.close(); return { ok: false, error: `파일이 ${files.length}개예요. ${limits.files}개까지 올릴 수 있어요.` }; }
  if (files.reduce((a, f) => a + f.e.uncompressedSize, 0) > limits.totalBytes * 2) { zip.close(); return { ok: false, error: `풀었을 때 ${mb(limits.totalBytes)} 를 넘어요.` + SHRINK }; }

  // 게임으로 열 폴더 고르기 (frontend/dist 같은 하위 폴더도 찾는다)
  const indexes = new Map<string, string>();
  try {
    // index.html 은 모양을 알아보는 데만 쓴다: 개수·합친 크기를 묶어서 읽는다
    let budget = 8 * 1024 ** 2;
    for (const f of files) {
      if (!/(^|\/)index\.html$/.test(f.name) || f.e.uncompressedSize >= 2 * 1024 ** 2 || indexes.size >= 200) continue;
      if ((budget -= f.e.uncompressedSize) < 0) break;
      indexes.set(f.name, await text(await openEntry(zip, f.e)));
    }
  } catch {
    zip.close();
    return { ok: false, error: 'zip 을 푸는 중에 문제가 생겼어요. 망가진 파일이 있어요.' };
  }
  const shape = pickRoot(files.map(f => f.name), n => indexes.get(n) ?? '', hint, allowBuild);
  if ('error' in shape) { zip.close(); return { ok: false, error: shape.error }; }
  const prefix = shape.prefix;
  const chosen = files.filter(f => f.name.startsWith(prefix));

  if (chosen.length > limits.files) { zip.close(); return { ok: false, error: `파일이 ${chosen.length}개예요. ${limits.files}개까지 올릴 수 있어요.` }; }
  const total = chosen.reduce((a, f) => a + f.e.uncompressedSize, 0);
  if (total > limits.totalBytes) { zip.close(); return { ok: false, error: `풀었을 때 ${mb(total)} 예요. ${mb(limits.totalBytes)} 까지 돼요.` + SHRINK }; }

  let gameJson: unknown = null;
  let written = 0;
  await fs.mkdir(dest, { recursive: true });
  try {
    for (const { e, name } of chosen) {
      const rel = name.slice(prefix.length);
      const out = path.join(dest, rel);
      await fs.mkdir(path.dirname(out), { recursive: true });
      // 목차를 속인 zip 대비: 실제로 풀린 양도 센다
      written += await writeCapped(await openEntry(zip, e), out, limits.totalBytes - written);
      if (rel === 'game.json') { try { gameJson = JSON.parse(await fs.readFile(out, 'utf8')); } catch { gameJson = null; } }
    }
  } catch {
    await fs.rm(dest, { recursive: true, force: true });
    return { ok: false, error: 'zip 을 푸는 중에 문제가 생겼어요. 망가진 파일이 있어요.' };
  } finally {
    zip.close();
  }
  return { ok: true, fileCount: chosen.length, totalBytes: total, skipped, notes: shape.notes, gameJson, build: shape.build };
}

const openEntry = (zip: yauzl.ZipFile, e: yauzl.Entry) =>
  new Promise<NodeJS.ReadableStream>((res, rej) => zip.openReadStream(e, (err, s) => (err ? rej(err) : res(s!))));

const mb = (n: number) => `${Math.round(n / 1024 ** 2)}MB`;
