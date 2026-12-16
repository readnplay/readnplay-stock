// 재고 자료. GET = 전체 현황, GET ?history=1 = 기록, POST {op} = 저장
import { q, guard, str, int, newId, JPEG } from './_lib.js';

const bare = s => s.replace(/^\d+\.? /, ''); // "01 빨강" → "빨강"
async function setTerms(o) {
  const rows = Object.entries(o).slice(0, 500).map(([ko, ru]) => ({ ko: str(ko), ru: str(ru, 80) })).filter(t => t.ko && t.ru);
  if (rows.length) await q(`insert into terms(ko, ru) select ko, ru from jsonb_to_recordset($1::jsonb) as r(ko text, ru text) on conflict(ko) do update set ru=excluded.ru`, [JSON.stringify(rows)]);
  return rows.length;
}

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  if (req.method === 'GET') {
    if (req.query.history) {
      return res.json({
        counts: await q(`select c.id, c.item_id, c.qty, c.pct, c.who, c.at, c.source, c.photo_id, c.ai_qty, c.verified, c.note
          from counts c order by c.id desc limit 2000`),
        photos: await q(`select id, at, who, product, stage, mode, saved, jsonb_array_length(pages) as pages, (result is not null) as read from photos order by at desc limit 60`),
      });
    }
    const [items, stock, naver, skill, refs, terms, sold, state] = await Promise.all([
      q('select * from items order by sort, id'),
      q(`select distinct on (item_id) item_id, qty, pct, who, at, source, photo_id, ai_qty, verified from counts order by item_id, id desc`),
      q('select * from naver order by product, name'),
      q(`select i.product, count(*)::int as n, round(avg(abs(c.ai_qty-c.qty)::numeric / greatest(c.qty,1))*100)::int as diff
         from counts c join items i on i.id=c.item_id where c.source='photo' and c.verified and c.qty is not null and c.ai_qty is not null group by i.product`),
      q('select id, product, note from refs order by product, at'),
      q('select ko, ru from terms'),
      // 마지막으로 센 뒤에 나간 양(오후 1시 전에 세면 그날 판매부터, 그 뒤면 다음 날부터). 승인 전 로켓 입고는 승인분과 겹치는 만큼 뺀다
      q(`with c as (select distinct on (item_id) item_id, ((at at time zone 'Asia/Seoul') + interval '11 hours')::date as cut from counts order by item_id, id desc),
         o as (select item_id, day, qty, channel='쿠팡로켓' as rk from sales
           union all select r.item_id, r.day, greatest(0, r.qty - coalesce((select sum(s.qty) from sales s where s.po=r.po and s.item_id=r.item_id), 0)), true from rocket r),
         a as (select o.item_id, coalesce(sum(o.qty) filter (where o.day >= c.cut), 0)::float as since, coalesce(sum(o.qty) filter (where o.day > (now() at time zone 'Asia/Seoul')::date - 30), 0)::float as m30,
           coalesce(sum(o.qty) filter (where o.rk and o.day > (now() at time zone 'Asia/Seoul')::date - 30), 0)::float as rocket30 from o left join c using(item_id) group by o.item_id),
         p as (select item_id, sum(planned)::int as planned from rocket where planned > 0 group by item_id)
         select item_id, coalesce(since, 0) as since, coalesce(m30, 0) as m30, coalesce(rocket30, 0) as rocket30, coalesce(planned, 0) as planned from a full join p using(item_id)`),
      q('select k, v, at, at < now() - interval \'1 hour\' as old from state'),
    ]);
    return res.json({ items, stock, naver, skill, refs, terms: Object.fromEntries(terms.map(t => [t.ko, t.ru])), sold, state: Object.fromEntries(state.map(s => [s.k, s])), auto: !!process.env.SALES_URL, ai: !!process.env.ANTHROPIC_API_KEY || !!process.env.AI_MOCK });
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
      .map(r => ({ item_id: str(r.item_id), qty: int(r.qty), pct: int(r.qty) === null && int(r.pct) !== null ? Math.min(100, int(r.pct)) : null, ai_qty: int(r.ai_qty), verified: source === 'photo' ? r.verified === true : true }))
      .filter((r, n, all) => known.has(r.item_id) && (r.qty !== null || r.pct !== null) && all.findLastIndex(x => x.item_id === r.item_id) === n);
    if (!rows.length) return res.status(400).json({ error: '저장할 숫자가 없어요' });
    const product = str(b.product, 30), photo = b.photo_id ? str(b.photo_id) : null;
    // 사진 표시와 숫자 저장을 한 번에: 같은 사진은 두 번 저장되지 않고, 실패하면 둘 다 안 된다
    const done = await q(`with p as (update photos set saved=true, mode=case when $3='sheet' then 'sheet' else 'count' end, product=case when $6<>'' then $6 else product end where id=$4 and not saved returning id)
      insert into counts(item_id, qty, pct, who, source, photo_id, ai_qty, verified, note)
      select r.item_id, r.qty, r.pct, $2, $3, $4, r.ai_qty, r.verified, $5
      from jsonb_to_recordset($1::jsonb) as r(item_id text, qty int, pct int, ai_qty int, verified boolean)
      where $4::text is null or exists(select 1 from p) returning id`,
      [JSON.stringify(rows), who, source, photo, str(b.note, 200), product]);
    if (!done.length) return res.status(409).json({ error: '이미 저장한 사진이에요' });
    return res.json({ ok: true, saved: rows.length });
  }

  if (b.op === 'item') {
    const i = b.item || {};
    const v = [str(i.product, 30), i.stage === 'raw' ? 'raw' : 'done', str(i.name, 40), str(i.col, 20), str(i.unit, 10) || '개',
      /^#[0-9a-f]{6}$/i.test(i.color || '') ? i.color : '', int(i.reorder), str(i.hint, 300), i.active !== false, int(i.full_qty) || null, str(i.part, 30)];
    if (!v[0] || !v[2]) return res.status(400).json({ error: '제품과 품목 이름을 적어 주세요' });
    if (i.ru !== undefined) await setTerms({ [bare(v[2])]: i.ru, ...(v[3] && i.col_ru !== undefined ? { [v[3]]: i.col_ru } : {}) });
    if (i.id) {
      const r = await q(`update items set product=$1, stage=$2, name=$3, col=$4, unit=$5, color=$6, reorder=$7, hint=$8, active=$9, full_qty=$10, part=$11 where id=$12 returning id`, [...v, str(i.id)]);
      if (!r.length) return res.status(404).json({ error: '품목을 찾지 못했어요' });
      return res.json({ ok: true, id: r[0].id });
    }
    const id = newId();
    await q(`insert into items(product, stage, name, col, unit, color, reorder, hint, active, full_qty, part, id, sort)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, coalesce((select max(sort)+1 from items where product=$1), (select coalesce(max(sort),0)+100 from items)))`, [...v, id]);
    return res.json({ ok: true, id });
  }

  if (b.op === 'seed') { // 처음 품목 넣기: 이미 있는 품목은 건드리지 않는다
    const rows = (Array.isArray(b.items) ? b.items : []).slice(0, 500);
    const r = await q(`insert into items(id, product, stage, name, col, unit, color, reorder, hint, part, sort)
      select r.id, r.product, r.stage, r.name, coalesce(r.col,''), coalesce(r.unit,'개'), coalesce(r.color,''), r.reorder, coalesce(r.hint,''), coalesce(r.part,''), r.sort
      from jsonb_to_recordset($1::jsonb) as r(id text, product text, stage text, name text, col text, unit text, color text, reorder int, hint text, part text, sort int)
      on conflict(id) do nothing returning id`, [JSON.stringify(rows)]);
    // 구성품 묶음이 비어 있는 품목에만 채운다(화면에서 고친 것은 그대로)
    await q(`update items i set part=r.part from jsonb_to_recordset($1::jsonb) as r(id text, part text) where i.id=r.id and i.part='' and r.part<>''`, [JSON.stringify(rows)]);
    return res.json({ ok: true, added: r.length });
  }

  if (b.op === 'terms') { // 품목 이름의 러시아어
    return res.json({ ok: true, saved: await setTerms(b.terms || {}) });
  }

  if (b.op === 'ref_add') { // 제품 본보기 사진
    const product = str(b.product, 30);
    const [old] = b.photo_id ? await q(`select translate(encode(data,'base64'), E'\\n', '') as d from photo_files where photo_id=$1 and n=0`, [str(b.photo_id)]) : [];
    const data = old ? old.d : b.data;
    if (!product || !JPEG(data)) return res.status(400).json({ error: '사진을 다시 골라 주세요' });
    const [{ n }] = await q('select count(*)::int as n from refs where product=$1', [product]);
    if (n >= 60) return res.status(400).json({ error: '본보기 사진은 제품마다 60장까지예요. 하나를 지우고 넣어 주세요' });
    const id = newId();
    await q(`insert into refs(id, product, note, data) values($1,$2,$3,decode($4,'base64'))`, [id, product, str(b.note, 200), data]);
    return res.json({ ok: true, id });
  }
  if (b.op === 'full') { // 칸마다 '가득 찼을 때 개수'를 한꺼번에
    for (const [col, n] of Object.entries(b.cols || {}).slice(0, 20)) await q('update items set full_qty=$1 where product=$2 and col=$3', [int(n) || null, str(b.product, 30), col]);
    return res.json({ ok: true });
  }
  if (b.op === 'ref_del') {
    await q('delete from refs where id=$1', [str(b.id)]);
    return res.json({ ok: true });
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
