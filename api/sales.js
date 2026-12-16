// 판매로 나간 양 가져오기. POST = 매출 사이트에서 새로 읽기, POST {map} = 제품 연결표, POST {rocket} = 쿠팡 로켓 발주·입고(사무실 PC)
// 매출 사이트 주소는 환경변수 SALES_URL. 날짜·판매처·제품·수량만 쓰고 금액과 주문 정보는 저장하지 않는다.
import { q, guard, str, int } from './_lib.js';

const DAYS = 60;
const kst = (shift = 0) => new Date(Date.now() + 9 * 3600e3 + shift * 864e5).toISOString().slice(0, 10);
const dayBefore = d => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

function csv(text) {
  const out = []; let row = [], cell = '', inq = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inq) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else inq = false; }
    else if (c === '"') inq = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  const head = out.shift() || [];
  return out.map(r => Object.fromEntries(head.map((h, n) => [h.replace(/^\uFEFF/, ''), r[n] ?? ''])));
}

async function mapper() {
  const m = new Map();
  for (const r of await q('select * from sale_map')) { const k = [r.channel, r.product, r.variant].join('|'); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return (ch, p, v) => m.get([ch, p, v].join('|')) || m.get(['', p, v].join('|'));
}

async function sync() {
  if (!process.env.SALES_URL) throw new Error('매출 사이트 주소가 없어요');
  const from = kst(-DAYS);
  const r = await fetch(`${process.env.SALES_URL}/api/sales?lines=1&from=${from}`, { signal: AbortSignal.timeout(25000) });
  const lines = r.ok ? csv(await r.text()) : [];
  if (!lines.length || !('주문키' in lines[0]) || !('수량' in lines[0])) throw new Error('매출 자료를 읽지 못했어요'); // 빈 자료로 덮어쓰지 않는다
  const find = await mapper(), sum = new Map(), left = new Map(); let away = 0;
  for (const l of lines) {
    const n = Number(l['수량']), ch = l['판매처']; let day = l['날짜'];
    if (!isDay(day) || !n) continue;
    if (ch === 'N배송' && /^naver-api/.test(l['원본행'])) { if (day >= kst(-30)) away += n; continue; } // 네이버 창고에서 나간 것
    const rocket = ch === '쿠팡로켓'; if (rocket) day = dayBefore(day); // 로켓은 쿠팡 입고 하루 전에 나간 것으로 본다
    if (day < from) continue;
    const hit = find(ch, l['제품'], l['세부분류']);
    if (!hit) { const k = `${l['제품']} ${l['세부분류']}`.trim(); left.set(k, (left.get(k) || 0) + n); continue; }
    const po = rocket ? (/^R:[^:]*:\d+:(\d+):/.exec(l['주문키'])?.[1] || '') : '';
    for (const h of hit) if (h.item_id) { const k = [day, ch, h.item_id, po].join('|'); sum.set(k, (sum.get(k) || 0) + n * Number(h.n)); }
  }
  const rows = [...sum].map(([k, qty]) => { const [day, channel, item_id, po] = k.split('|'); return { day, channel, item_id, po, qty }; });
  if (!rows.length) throw new Error('재고와 연결된 판매가 없어요');
  const state = { ok: true, left: [...left].map(([name, qty]) => ({ name, qty })).slice(0, 30), away, last: lines.reduce((a, l) => l['판매처'] !== '쿠팡로켓' && l['날짜'] > a ? l['날짜'] : a, '') };
  // 지우기와 넣기를 한 SQL로: 중간에 실패하면 예전 자료가 그대로 남는다
  await q(`with d as (delete from sales where day >= $2::date), s as (insert into state(k, v, at) values('sales', $3::jsonb, now()) on conflict(k) do update set v=excluded.v, at=now())
    insert into sales(day, channel, item_id, qty, po) select r.day, r.channel, r.item_id, r.qty, r.po from jsonb_to_recordset($1::jsonb) as r(day date, channel text, item_id text, qty numeric, po text)`,
    [JSON.stringify(rows), from, JSON.stringify(state)]);
  return rows.length;
}

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();
  const b = req.body || {};
  if (Array.isArray(b.map)) { // 연결표를 통째로 바꾼다
    const rows = b.map.slice(0, 500).map(r => ({ channel: str(r.channel, 20), product: str(r.product, 60), variant: str(r.variant, 60), item_id: str(r.item_id), n: Number(r.n ?? 1) })).filter(r => r.product && r.n > 0);
    const known = new Set((await q('select id from items')).map(i => i.id)), bad = rows.filter(r => r.item_id && !known.has(r.item_id));
    if (!rows.length || bad.length) return res.status(400).json({ error: '없는 품목이 있어요: ' + bad.map(r => r.item_id).join(', ') });
    await q(`with k as (select * from jsonb_to_recordset($1::jsonb) as r(channel text, product text, variant text, item_id text, n numeric)),
      d as (delete from sale_map m where not exists(select 1 from k where (k.channel, k.product, k.variant, k.item_id) = (m.channel, m.product, m.variant, m.item_id)))
      insert into sale_map(channel, product, variant, item_id, n) select channel, product, variant, item_id, n from k on conflict(channel, product, variant, item_id) do update set n=excluded.n`, [JSON.stringify(rows)]);
  }
  if (Array.isArray(b.rocket)) { // 로켓 발주: qty = 입고된 수, planned = 확정했지만 아직 안 들어간 수
    const find = await mapper(), rows = [], miss = [];
    for (const r of b.rocket.slice(0, 500)) {
      const hit = find('', '로켓', str(r.sku, 20)); if (!hit) { miss.push(r.sku); continue; }
      if (isDay(r.day) && /^\d+$/.test(r.po)) for (const h of hit) if (h.item_id) rows.push({ po: r.po, item_id: h.item_id, qty: int(r.qty) || 0, planned: int(r.planned) || 0, day: dayBefore(r.day) });
    }
    if (miss.length) return res.status(400).json({ error: '모르는 로켓 상품: ' + [...new Set(miss)].join(', ') });
    if (!rows.length) return res.status(400).json({ error: '로켓 자료가 비었어요' });
    await q(`with k as (select * from jsonb_to_recordset($1::jsonb) as r(po text, item_id text, qty int, planned int, day date)),
      d as (delete from rocket r where not exists(select 1 from k where k.po=r.po and k.item_id=r.item_id)), s as (insert into state(k, v, at) values('rocket', '{"ok":true}', now()) on conflict(k) do update set at=now())
      insert into rocket(po, item_id, qty, planned, day) select po, item_id, sum(qty), sum(planned), max(day) from k group by po, item_id
      on conflict(po, item_id) do update set qty=excluded.qty, planned=excluded.planned, day=excluded.day`, [JSON.stringify(rows)]);
  }
  try { return res.json({ ok: true, saved: await sync() }); }
  catch (e) {
    console.error('sales', e.message);
    await q(`insert into state(k, v, at) values('sales_fail', $1::jsonb, now()) on conflict(k) do update set v=excluded.v, at=now()`, [JSON.stringify({ why: e.message.slice(0, 200) })]);
    return res.status(502).json({ error: '판매 자료를 새로 읽지 못했어요. 마지막으로 읽은 판매까지만 뺐어요' });
  }
}
