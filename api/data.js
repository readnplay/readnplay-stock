// 재고 자료. GET = 전체 현황, GET ?history=1 = 기록, POST {op} = 저장
import { q, guard, str, int, newId } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  if (req.method === 'GET') {
    if (req.query.history) {
      return res.json({
        counts: await q(`select c.id, c.item_id, c.qty, c.who, c.at, c.source, c.photo_id, c.ai_qty, c.verified, c.note
          from counts c order by c.id desc limit 2000`),
        photos: await q(`select id, at, who, product, stage, mode, saved, jsonb_array_length(pages) as pages, (result is not null) as read from photos order by at desc limit 60`),
      });
    }
    const [items, stock, naver, skill, who] = await Promise.all([
      q('select * from items order by sort, id'),
      q(`select distinct on (item_id) item_id, qty, who, at, source, photo_id, verified from counts order by item_id, id desc`),
      q('select * from naver order by product, name'),
      q(`select i.product, count(*)::int as n, round(avg(abs(c.ai_qty-c.qty)::numeric / greatest(c.qty,1))*100)::int as diff
         from counts c join items i on i.id=c.item_id where c.source='photo' and c.verified and c.ai_qty is not null group by i.product`),
      q(`select who, max(at) as at from counts group by who order by 2 desc limit 8`),
    ]);
    return res.json({ items, stock, naver, skill, who: who.map(w => w.who), ai: !!process.env.ANTHROPIC_API_KEY || !!process.env.AI_MOCK });
  }
  if (req.method !== 'POST') return res.status(405).end();
  const b = req.body || {};

  if (b.op === 'count') {
    const who = str(b.who, 20);
    if (!who) return res.status(400).json({ error: '이름을 적어 주세요' });
    const source = ['manual', 'sheet', 'photo'].includes(b.source) ? b.source : 'manual';
    if (source !== 'manual' && !b.photo_id) return res.status(400).json({ error: '사진 정보가 없어요' });
    const known = new Set((await q('select id from items')).map(i => i.id));
    const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 400)
      .map(r => ({ item_id: str(r.item_id), qty: int(r.qty), ai_qty: int(r.ai_qty), verified: source === 'photo' ? r.verified === true : true }))
      .filter((r, n, all) => known.has(r.item_id) && r.qty !== null && all.findLastIndex(x => x.item_id === r.item_id) === n);
    if (!rows.length) return res.status(400).json({ error: '저장할 숫자가 없어요' });
    const photo = b.photo_id ? str(b.photo_id) : null;
    // 사진 표시와 숫자 저장을 한 번에: 같은 사진은 두 번 저장되지 않고, 실패하면 둘 다 안 된다
    const done = await q(`with p as (update photos set saved=true where id=$4 and not saved returning id)
      insert into counts(item_id, qty, who, source, photo_id, ai_qty, verified, note)
      select r.item_id, r.qty, $2, $3, $4, r.ai_qty, r.verified, $5
      from jsonb_to_recordset($1::jsonb) as r(item_id text, qty int, ai_qty int, verified boolean)
      where $4::text is null or exists(select 1 from p) returning id`,
      [JSON.stringify(rows), who, source, photo, str(b.note, 200)]);
    if (!done.length) return res.status(409).json({ error: '이미 저장한 사진이에요' });
    return res.json({ ok: true, saved: rows.length });
  }

  if (b.op === 'item') {
    const i = b.item || {};
    const v = [str(i.product, 30), i.stage === 'raw' ? 'raw' : 'done', str(i.name, 40), str(i.col, 20), str(i.unit, 10) || '개',
      /^#[0-9a-f]{6}$/i.test(i.color || '') ? i.color : '', int(i.reorder), str(i.hint, 300), i.active !== false];
    if (!v[0] || !v[2]) return res.status(400).json({ error: '제품과 품목 이름을 적어 주세요' });
    if (i.id) {
      const r = await q(`update items set product=$1, stage=$2, name=$3, col=$4, unit=$5, color=$6, reorder=$7, hint=$8, active=$9 where id=$10 returning id`, [...v, str(i.id)]);
      if (!r.length) return res.status(404).json({ error: '품목을 찾지 못했어요' });
      return res.json({ ok: true, id: r[0].id });
    }
    const id = newId();
    await q(`insert into items(product, stage, name, col, unit, color, reorder, hint, active, id, sort)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, coalesce((select max(sort)+1 from items where product=$1), (select coalesce(max(sort),0)+100 from items)))`, [...v, id]);
    return res.json({ ok: true, id });
  }

  if (b.op === 'seed') { // 처음 품목 넣기: 이미 있는 품목은 건드리지 않는다
    const rows = (Array.isArray(b.items) ? b.items : []).slice(0, 500);
    const r = await q(`insert into items(id, product, stage, name, col, unit, color, reorder, hint, sort)
      select r.id, r.product, r.stage, r.name, coalesce(r.col,''), coalesce(r.unit,'개'), coalesce(r.color,''), r.reorder, coalesce(r.hint,''), r.sort
      from jsonb_to_recordset($1::jsonb) as r(id text, product text, stage text, name text, col text, unit text, color text, reorder int, hint text, sort int)
      on conflict(id) do nothing returning id`, [JSON.stringify(rows)]);
    return res.json({ ok: true, added: r.length });
  }

  if (b.op === 'naver') { // 스마트스토어 재고(사무실 PC가 읽어서 보내 준다)
    const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 300).map(r => ({ no: str(r.no), product: str(r.product, 30), name: str(r.name, 200), stock: int(r.stock), status: str(r.status, 20) })).filter(r => r.no);
    await q(`insert into naver(no, product, name, stock, status, at)
      select r.no, r.product, r.name, r.stock, r.status, now() from jsonb_to_recordset($1::jsonb) as r(no text, product text, name text, stock int, status text)
      on conflict(no) do update set product=excluded.product, name=excluded.name, stock=excluded.stock, status=excluded.status, at=now()`, [JSON.stringify(rows)]);
    return res.json({ ok: true, saved: rows.length });
  }
  res.status(400).json({ error: '알 수 없는 요청이에요' });
}
