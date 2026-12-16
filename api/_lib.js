// 공용: 비밀번호 확인, DB 연결(배포 = Neon, 내 PC 시험 = PGlite), 표 만들기
import crypto from 'node:crypto';

let run, ready;

async function connect() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(url);
    return (text, params = []) => sql.query(text, params);
  }
  if (process.env.VERCEL) throw new Error('DATABASE_URL 없음');
  const name = '@electric-sql/pglite';
  const { PGlite } = await import(name);
  const db = new PGlite(process.env.PGLITE_DIR || './.localdata/pg');
  return async (text, params = []) => (await db.query(text, params)).rows;
}

const SCHEMA = [
  `create table if not exists items(
    id text primary key, product text not null, stage text not null check (stage in ('raw','done')),
    name text not null, col text not null default '', unit text not null default '개', color text not null default '',
    reorder int, full_qty int, hint text not null default '', sort int not null default 0, active boolean not null default true)`,
  `create table if not exists photos(
    id text primary key, at timestamptz not null default now(), who text not null, product text not null default '',
    stage text not null default '', mode text not null, pages jsonb not null default '[]', result jsonb, saved boolean not null default false)`,
  `create table if not exists photo_files(photo_id text not null references photos(id), n int not null, data bytea not null, primary key(photo_id, n))`,
  `create table if not exists counts(
    id bigserial primary key, item_id text not null references items(id), qty int check (qty >= 0), pct int check (pct between 0 and 100), who text not null,
    at timestamptz not null default now(), source text not null, photo_id text, ai_qty int, verified boolean not null default true,
    note text not null default '', check (qty is not null or pct is not null))`,
  `alter table items add column if not exists part text not null default ''`, // 구성품 묶음(글자, 카드, 포장 …)
  `create index if not exists counts_item on counts(item_id, id desc)`,
  `create table if not exists naver(no text primary key, product text not null default '', name text not null, stock int, status text, at timestamptz not null default now())`,
  `create table if not exists refs(id text primary key, product text not null, note text not null default '', at timestamptz not null default now(), data bytea not null)`,
  `create table if not exists terms(ko text primary key, ru text not null)`,
  // 판매로 나간 양. po = 쿠팡 로켓 발주번호(승인 전 입고와 두 번 빼지 않으려고)
  `create table if not exists sales(day date not null, channel text not null, item_id text not null, qty numeric not null, po text not null default '')`,
  `create index if not exists sales_item on sales(item_id, day)`,
  // 매출 자료의 제품 이름 → 재고 품목. channel '' = 모든 판매처, item_id '' = 재고에서 빼지 않는 상품
  `create table if not exists sale_map(channel text not null default '', product text not null, variant text not null default '', item_id text not null, n numeric not null default 1, primary key(channel, product, variant, item_id))`,
  `create table if not exists rocket(po text not null, item_id text not null, qty int not null, planned int not null, day date not null, primary key(po, item_id))`,
  `create table if not exists state(k text primary key, v jsonb not null, at timestamptz not null default now())`,
  `create table if not exists meter(k text primary key, n int not null default 0)`,
];

export async function q(text, params) {
  run ||= connect();
  const f = await run;
  ready ||= (async () => { for (const s of SCHEMA) await f(s); })();
  try { await ready; } catch (e) { ready = null; throw e; }
  return f(text, params);
}

// 시간 단위로 횟수를 세고, 한도를 넘었으면 false
export async function meter(key, limit) {
  const [r] = await q(`insert into meter(k,n) values($1,1) on conflict(k) do update set n=meter.n+1 returning n`, [key]);
  return r.n <= limit;
}

export const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

const token = () => crypto.createHmac('sha256', String(process.env.SESSION_SECRET || process.env.APP_PIN)).update('stock:' + process.env.APP_PIN + ':' + (process.env.LINK_KEY || '')).digest('hex');
const same = (a, b) => {
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

export function checkPin(pin) { return !!process.env.APP_PIN && same(pin, process.env.APP_PIN); }
// 전용 링크의 열쇠(32자 이상 임의 값). 바꾸면 예전 링크와 로그인이 모두 끊긴다
export function checkKey(key) { const k = process.env.LINK_KEY || ''; return k.length >= 32 && same(key, k); }
export function setLogin(res) {
  res.setHeader('Set-Cookie', `stock_auth=${token()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=15552000${process.env.VERCEL ? '; Secure' : ''}`);
}
export function authed(req) {
  if (!process.env.APP_PIN) return false; // 비밀번호가 없으면 열지 않는다
  const m = /(?:^|;\s*)stock_auth=([a-f0-9]+)/.exec(req.headers.cookie || '');
  return !!m && same(m[1], token());
}

// 공통 머리: 캐시 금지 + 로그인 확인
export function guard(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (authed(req)) return true;
  res.status(401).json({ error: '비밀번호가 필요해요' });
  return false;
}

export const str = (v, n = 60) => String(v ?? '').trim().slice(0, n);
export const int = v => (v === null || v === undefined || v === '' || !Number.isFinite(+v)) ? null : Math.min(9999999, Math.max(0, Math.round(+v)));
export const newId = () => today().replace(/-/g, '') + '-' + crypto.randomBytes(6).toString('hex');
export const JPEG = s => typeof s === 'string' && s.startsWith('/9j/') && s.length < 2_500_000 && /^[A-Za-z0-9+/=]+$/.test(s);
