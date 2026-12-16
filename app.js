'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mem = {
  get(k, d = '') { try { return JSON.parse(localStorage.getItem('stock:' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { v === null ? localStorage.removeItem('stock:' + k) : localStorage.setItem('stock:' + k, JSON.stringify(v)); } catch {} },
};

/* ---------- 말: 한국어 / 러시아어 ---------- */
let lang = mem.get('lang') || (/^ru/i.test(navigator.language) ? 'ru' : 'ko');
const ru = () => lang === 'ru';
const tr = s => ru() ? RU[s] ?? s : s;                                  // 그대로 쓰는 글(서버가 보낸 안내 포함)
const t = (s, ...v) => tr(s.reduce((a, b, n) => a + `{${n - 1}}` + b)).replace(/\{(\d)\}/g, (_, n) => v[n]); // t`마지막 점검 ${x}`
const word = s => ru() ? D?.terms[s] || s : s;                           // 제품·칸·단위 이름
const nm = s => { if (!ru()) return s; const m = /^(\d+\.? )(.+)$/.exec(s); return D.terms[s] || (m ? m[1] + word(m[2]) : s); }; // "01 빨강" → "01 Красный"
const num = n => Number(n).toLocaleString('ko-KR');
const part = (d, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', ...o }).format(new Date(d));
const day = d => ru() ? part(d, { day: '2-digit', month: '2-digit' }).replace('/', '.') : part(d, { month: 'numeric' }) + '/' + part(d, { day: 'numeric' });
const time = d => day(d) + ' ' + part(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const stageName = s => s === 'raw' ? t`구성품` : s === 'done' ? t`완제품` : '';
const srcName = s => ({ manual: t`직접 적음`, sheet: t`손글씨 사진`, photo: t`실물 사진`, auto: t`사진`, count: t`실물 사진` }[s] || '');

const ICON = {
  now: '<path d="M6 20V11M12 20V4M18 20v-7M3 20h18"/>', photo: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  write: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>', log: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  set: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
};
const svg = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
let D, S = {}, O = {}, tab = 'now', product = mem.get('product');

async function api(path, body) {
  let r;
  try { r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); }
  catch { throw new Error(t`인터넷 연결을 확인해 주세요`); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { login(); throw new Error(t`다시 로그인해 주세요`); }
  if (!r.ok) throw new Error(j.error ? tr(j.error) : r.status === 413 ? t`사진이 너무 커요. 장수를 줄여 주세요` : t`잠시 뒤 다시 해 주세요`);
  return j;
}
let toastT;
function toast(m) { const e = $('#toast'); e.textContent = m; e.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { e.hidden = true; }, 3500); }
async function load() {
  D = await api('data');
  S = Object.fromEntries(D.stock.map(s => [s.item_id, s])); O = Object.fromEntries((D.sold || []).map(s => [s.item_id, s]));
  freshSales();
}
// 판매 자료가 1시간 넘게 묵었으면 뒤에서 새로 읽고 화면을 고친다
let salesT = 0;
function freshSales() {
  const s = D.state?.sales; if (!D.auto || (s && !s.old) || Date.now() - salesT < 600e3) return;
  salesT = Date.now();
  api('sales', {}).then(load).then(() => { if (tab === 'now' && !$('#login') && !$('#dlg').open) now(); }).catch(() => {});
}
const products = () => [...new Set(D.items.filter(i => i.active).map(i => i.product))];
const itemsOf = (p, stage) => D.items.filter(i => i.active && i.product === p && (!stage || i.stage === stage));
const sw = i => i.color ? `<span class="sw" style="background:${esc(i.color)}"></span>` : '';
const full = i => nm(i.name) + (i.col ? (ru() ? ' · ' + word(i.col).toLowerCase() : ' ' + i.col) : '');
const label = (i, text) => `<span class="nm">${sw(i)}<span>${esc(text)}</span></span>`;
const top_ = (title, extra = '') => `<div class="top"><h1>${title}</h1>${extra}<button class="btn line" data-a="lang" lang="${ru() ? 'ko' : 'ru'}">${ru() ? '한국어' : 'Русский'}</button></div>`;
function setProduct(p) { product = p; mem.set('product', p); }

// 지금 재고: n = 개수(모르면 null), pct = 채워진 정도, est = 어림
// %로 적은 품목은 [품목 설정]에 '가득 찼을 때 개수'가 있으면 개수로 바꿔 보여 준다
function have(i) {
  const s = i && S[i.id]; if (!s) return null;
  const base = s.qty !== null ? s.qty : i.full_qty ? Math.round(i.full_qty * s.pct / 100) : null, out = O[i.id]?.since || 0;
  // n = 사람이 마지막으로 적은 최종본(판매로 저절로 바뀌지 않는다), left = 그 뒤 판매를 뺀 참고 수
  return { n: base, left: base === null ? null : Math.max(0, base - out), pct: s.qty !== null ? null : s.pct, est: s.qty === null || (s.source === 'photo' && !s.verified && s.ai_qty === s.qty), base, out, over: base !== null && out > base };
}
const val = i => have(i)?.n ?? null;
const isLow = i => i.reorder !== null && val(i) !== null && val(i) < i.reorder;
const text = h => h.n === null ? h.pct + '%' : num(h.n);

// 품목을 표 모양으로: 칸 이름(col)이 있으면 이름×칸 표, 없으면 종류별 목록
function shape(items) {
  const g = items.filter(i => i.col), cols = [...new Set(g.map(i => i.col))], names = [...new Set(g.map(i => i.name))];
  return {
    cols,
    rows: names.map(n => ({ name: n, first: g.find(i => i.name === n), cells: cols.map(c => g.find(i => i.name === n && i.col === c)) })),
    // 완제품 먼저, 그다음 구성품을 묶음(글자, 카드, 포장 …)별로: [제목, 품목들, 종류]
    lists: [['done', ''], ...[...new Set(items.filter(i => !i.col && i.stage === 'raw').map(i => i.part || ''))].map(k => ['raw', k])]
      .map(([s, k]) => [k ? word(k) : stageName(s), items.filter(i => !i.col && i.stage === s && (s === 'done' || (i.part || '') === k)), s]).filter(x => x[1].length),
  };
}
const isBlock = cols => cols.includes('뚜껑') && cols.includes('몸체');
function canMake(r, cols) {
  const a = val(r.cells[cols.indexOf('뚜껑')]), b = val(r.cells[cols.indexOf('몸체')]);
  return a === null || b === null ? null : Math.min(a, b);
}

/* ---------- 로그인 ---------- */
function login() {
  document.documentElement.lang = lang;
  $('#nav').hidden = true;
  $('#main').innerHTML = `<form id="login" class="card"><div class="top"><h2 style="flex:1">${t`재고 관리`}</h2><button type="button" class="btn line" data-a="lang">${ru() ? '한국어' : 'Русский'}</button></div><p class="sub">${t`리드앤플레이 직원만 볼 수 있어요.`}</p>
    <label class="f"><span class="l">${t`이름`}</span><input type="text" name="who" maxlength="20" autocomplete="name" required value="${esc(mem.get('who'))}"></label>
    <label class="f"><span class="l">${t`비밀번호`}</span><input type="password" name="pin" autocomplete="current-password" required></label>
    <div class="msg bad" role="alert" hidden></div><p class="f"><button class="btn big">${t`들어가기`}</button></p></form>`;
  $('#login').onsubmit = async e => {
    e.preventDefault(); const f = e.target, b = $('.btn.big', f); b.disabled = true;
    try { await api('login', { pin: f.pin.value.trim() }); mem.set('who', f.who.value.trim()); await start(); }
    catch (x) { const m = $('.msg', f); m.textContent = x.message; m.hidden = false; b.disabled = false; }
  };
}

/* ---------- 재고 현황 ---------- */
function qty(i, bar, max) {
  if (!i) return '';
  const h = have(i);
  if (!h) return `<button type="button" class="q none" data-fix="${esc(i.id)}" aria-label="${esc(full(i))}">–</button>${bar ? '<span class="bar"></span>' : ''}`;
  const low = isLow(i), w = h.n === null ? h.pct : max ? h.n / max * 100 : 0;
  return `<button type="button" class="q${low ? ' low' : ''}" data-fix="${esc(i.id)}">${h.est && h.n !== null ? `<small>${t`약`} </small>` : ''}${text(h)}${low ? '<small class="low"> ▼</small>' : ''}</button>${h.out && h.n !== null ? `<span class="last">${t`판매 빼면 ${num(h.left)}`}</span>` : ''}${bar ? `<span class="bar"><i style="width:${w ? Math.max(3, w) : 0}%;background:${esc(i.color || '#7b93b3')}"></i></span>` : ''}`;
}
const maxOf = sh => Math.max(0, ...sh.rows.flatMap(r => r.cells.map(c => val(c) ?? 0)));
function matrix(sh) {
  const block = isBlock(sh.cols), max = maxOf(sh);
  return `<table class="t${block ? ' mb' : ''}"><thead><tr><th></th>${sh.cols.map(c => `<th>${esc(word(c))}</th>`).join('')}${block ? `<th>${t`조립 가능`}</th>` : ''}</tr></thead><tbody>${sh.rows.map(r => {
    const m = /^(\d+ )(.+)$/.exec(nm(r.name)), k = block ? canMake(r, sh.cols) : null;
    return `<tr><td><span class="nm">${sw(r.first)}<span>${m ? `<span class="no">${m[1]}</span>${esc(m[2])}` : esc(nm(r.name))}</span></span></td>${r.cells.map(c => `<td>${qty(c, true, max)}</td>`).join('')}${block ? `<td>${k === null ? '<span class="q none">–</span>' : `<span class="q">${num(k)}</span>`}</td>` : ''}</tr>`;
  }).join('')}</tbody></table>`;
}
const limit = i => i.reorder !== null ? t`기준 ${num(i.reorder)}` : '';
const list = a => `<table class="t"><tbody>${a.map(i => `<tr><td>${label(i, nm(i.name))}</td><td>${qty(i)}</td><td class="w"><span class="when">${limit(i)}</span></td></tr>`).join('')}</tbody></table>`;
function sums(sh) {
  if (!isBlock(sh.cols)) return null;
  const add = a => a.length ? a.reduce((x, y) => x + y, 0) : null;
  const out = [...sh.cols.map((c, n) => [word(c), add(sh.rows.map(r => val(r.cells[n])).filter(x => x !== null))]),
    [t`조립 가능`, add(sh.rows.map(r => canMake(r, sh.cols)).filter(x => x !== null))]];
  return out.some(x => x[1] !== null) ? out : null;
}
function lastOf(items) {
  const s = items.map(i => S[i.id]).filter(Boolean).sort((a, b) => a.at < b.at ? 1 : -1)[0];
  return s ? t`마지막 점검 ${day(s.at)} ${s.who}` : t`아직 센 적이 없어요`;
}
// 제품마다: 무엇이 얼마나 팔려서 빠졌는지
function soldBox(it) {
  const a = it.filter(i => O[i.id] && (O[i.id].m30 || O[i.id].planned || O[i.id].since)); if (!a.length) return '';
  const pl = a.filter(i => O[i.id].planned);
  return `<details class="sold"><summary>${t`판매로 나간 양`}</summary><table class="t s3"><thead><tr><th></th><th>${t`최근 30일`}</th><th>${t`적은 뒤 판매`}</th></tr></thead><tbody>${a.map(i => { const o = O[i.id], h = have(i);
    return `<tr><td>${label(i, full(i))}</td><td><span class="q">${num(o.m30)}</span>${o.rocket30 ? `<span class="last">${t`로켓 ${num(o.rocket30)}`}</span>` : ''}</td><td><span class="q${h && h.base !== null ? '' : ' none'}">${h && h.base !== null ? num(h.out) : '–'}</span>${h && h.over ? `<span class="last bad">${t`다시 세어 주세요`}</span>` : ''}</td></tr>`; }).join('')}</tbody></table>
    ${pl.length ? `<p class="msg">${t`쿠팡 로켓으로 곧 나갈 양`}: ${pl.map(i => esc(full(i)) + ' ' + num(O[i.id].planned)).join(', ')}</p>` : ''}</details>`;
}
// 빨리 챙길 품목: 1 = 지금 바로, 2 = 곧. 남은 수, 최근 30일 판매 속도, 로켓 발주, 발주 기준으로 정한다
function need(i) {
  const h = have(i), o = O[i.id] || {}; if (!h) return null;
  const left = h.left ?? h.pct, days = h.left !== null && o.m30 > 0 ? Math.floor(h.left / (o.m30 / 30)) : null, why = []; let lv = 0;
  const add = (l, w) => { lv = lv ? Math.min(lv, l) : l; why.push(w); };
  if (h.over) add(1, t`적은 수보다 많이 팔렸어요. 다시 적어 주세요`); else if (left === 0) add(1, t`하나도 없어요`);
  if (h.left !== null && o.planned > h.left) add(1, t`로켓 발주 ${num(o.planned)}개보다 적어요`);
  if (left > 0 && days !== null && days <= 21) add(days <= 7 ? 1 : 2, t`지금 속도면 약 ${days}일 치예요`);
  if (h.n === null && left > 0 && left <= 20) add(left <= 10 ? 1 : 2, t`${left}%만 남았어요`);
  if (h.left > 0 && h.left <= 10 && (i.reorder === null || h.left < i.reorder)) add(1, t`${num(h.left)}개만 남았어요`); // 발주 기준이 없어도 10개 이하면 알린다
  if (i.reorder !== null && h.left !== null && h.left < i.reorder) add(2, limit(i));
  if (lv && h.out && !h.over) why.push(t`판매 빼면 ${num(h.left)}`);
  return lv ? { i, lv, left, text: text(h), why: why.join(' · ') } : null;
}
function urgent() {
  const it = D.items.filter(i => i.active), a = it.map(need).filter(Boolean).sort((x, y) => x.lv - y.lv || x.left - y.left);
  const blind = it.filter(i => !have(i) && O[i.id]?.m30).sort((x, y) => O[y.id].m30 - O[x.id].m30), counted = it.some(have);
  const row = x => `<button class="item" data-p="${esc(x.i.product)}"><span>${label(x.i, word(x.i.product) + ' · ' + full(x.i))}<span class="sub">${esc(x.why)}</span></span><span class="tag ${x.lv === 1 ? 'bad' : 'warn'}">${x.lv === 1 ? t`지금 바로` : t`곧`}</span><span class="q${x.lv === 1 ? ' low' : ''}">${x.text}</span></button>`;
  return `<section class="card urgent"><h2>${t`빨리 발주 챙길 것`}${a.length ? ` <span class="tag bad">${a.length}</span>` : ''}</h2>
  ${a.length ? a.slice(0, 6).map(row).join('') + (a.length > 6 ? `<details><summary>${t`${a.length - 6}개 더 보기`}</summary>${a.slice(6).map(row).join('')}</details>` : '') : `<p class="sub">${counted ? t`센 품목 중에는 급한 것이 없어요.` : t`재고를 세어 적으면 급한 품목을 알려 드려요.`}</p>`}
  ${blind.length ? `<p class="msg warn">${t`많이 팔리는데 아직 세지 않았어요`}: ${blind.slice(0, 5).map(i => `${esc(word(i.product) + ' ' + full(i))} (${t`30일 ${num(O[i.id].m30)}개`})`).join(', ')}</p>` : ''}</section>`;
}
function salesNote() {
  const s = D.state?.sales; if (!s) return '';
  const f = D.state.sales_fail, bad = f && f.at > s.at;
  return `<p class="sub">${t`판매는 네이버, 쿠팡, 지마켓 등 매출 자료에서 읽어요. ${time(s.at)}에 읽음.`} ${s.v.away ? t`네이버 창고에서 나가는 N배송은 빼지 않아요(최근 30일 ${num(s.v.away)}개).` : ''}</p>${bad ? `<p class="msg bad">${t`판매 자료를 새로 읽지 못했어요. 마지막으로 읽은 판매까지만 뺐어요`}</p>` : ''}${s.v.left?.length ? `<details><summary>${t`재고 품목과 연결되지 않은 판매 ${s.v.left.length}가지`}</summary><p class="sub" lang="ko">${s.v.left.map(x => `${esc(x.name)} ${num(x.qty)}`).join(', ')}</p></details>` : ''}`;
}
// 구성품별 재고: 묶음마다 제목을 달고 종류 수와 아직 안 적은 수를 보여 준다
function parts(sh) {
  const a = sh.lists.filter(x => x[2] === 'raw'), n = a.flatMap(x => x[1]); if (!n.length) return '';
  const no = n.filter(i => !have(i)).length;
  return `<div class="parts"><h3>${t`구성품별 재고`} <span class="tag">${t`${n.length}가지`}</span>${no ? ` <span class="tag warn">${t`아직 안 적음 ${no}`}</span>` : ''}</h3>${a.map(([k, l]) => `${a.length > 1 || l[0].part ? `<h4>${esc(k)}</h4>` : ''}${list(l)}`).join('')}</div>`;
}
// 숫자를 누르면 바로 최종본을 고친다
function fix(id) {
  const i = D.items.find(x => x.id === id), s = S[id], d = $('#dlg');
  d.innerHTML = `<form id="fx"><h2>${esc(word(i.product))} · ${esc(full(i))}</h2><p class="sub">${s ? t`지금 최종 재고 ${s.qty === null ? s.pct + '%' : num(s.qty)} (${day(s.at)} ${esc(s.who)})` : t`아직 적은 적이 없어요`}</p>
  <div class="f fixq"><span class="l">${t`지금 남은 수`}</span>${inp(i, '', 'qty')}</div><p class="sub" style="margin-top:8px">${t`여기에 적은 수가 최종 재고가 돼요.`}</p>${whoBox()}
  <div class="btns" style="margin-top:14px"><button class="btn">${t`저장하기`}</button><button type="button" class="btn line" data-a="close">${t`닫기`}</button></div></form>`;
  d.showModal(); $('input.n', d).focus();
  $('#fx').onsubmit = async e => {
    e.preventDefault(); const b = $('.btn', e.target);
    try {
      const rows = Object.entries(readForm(e.target)).map(toRow), w = who(); if (!rows.length) throw new Error(t`숫자를 하나 이상 적어 주세요`);
      b.disabled = true; await api('data', { op: 'count', who: w, source: 'manual', rows }); d.close(); toast(t`저장했어요`); await load(); now();
    } catch (x) { b.disabled = false; toast(x.message); }
  };
}
function now() {
  const ps = products(), on = ps.includes(product) ? product : '', show = on ? [on] : ps;
  $('#main').innerHTML = `${top_(t`재고 현황`)}${urgent()}
  <div class="chips" style="margin-bottom:14px">${['', ...ps].map(p => `<button class="chip" data-p="${esc(p)}" aria-pressed="${on === p}">${p ? esc(word(p)) : t`전체`}</button>`).join('')}</div>
  ${show.map(p => {
    const it = itemsOf(p), sh = shape(it), su = sums(sh), nv = D.naver.filter(n => n.product === p), pct = it.some(i => have(i) && have(i).n === null);
    return `<section class="card"><div class="head"><div><h2>${esc(word(p))}</h2><p class="sub">${esc(lastOf(it))}</p></div><div class="btns"><button class="btn line" data-img="${esc(p)}">${t`이미지로 저장`}</button><button class="btn line" data-print="${esc(p)}">${t`빈 재고표 인쇄`}</button></div></div>
    ${pct ? `<p class="msg">${t`%는 얼마나 차 있는지예요. [품목 설정]에 가득 찼을 때 개수를 적으면 개수로 보여 드려요.`}</p>` : ''}
    ${su ? `<div class="sums" style="grid-template-columns:repeat(${su.length},1fr)">${su.map(([k, v]) => `<div><b>${v === null ? '–' : num(v)}</b><span>${esc(k)}</span></div>`).join('')}</div>` : ''}
    ${sh.rows.length ? matrix(sh) : ''}${sh.lists.filter(x => x[2] === 'done').map(([k, a]) => `<h3>${esc(k)}</h3>${list(a)}`).join('')}${parts(sh)}${soldBox(it)}
    ${nv.length ? `<details><summary>${t`스마트스토어에 적힌 재고 (상품 ${nv.length}개)`}</summary><p class="sub">${t`네이버에 적어 둔 수예요. 실제 재고와 다를 수 있어요. ${time(nv[0].at)}에 읽음`}</p><table class="t"><tbody>${nv.map(n => `<tr><td style="font-size:14px">${esc(n.name)}</td><td><span class="q">${n.stock === null ? '–' : num(n.stock)}</span></td></tr>`).join('')}</tbody></table></details>` : ''}</section>`;
  }).join('')}
  <p class="sub">${t`큰 숫자는 직접 적은 최종 재고예요. 숫자를 누르면 바로 고칠 수 있어요. ‘판매 빼면’은 참고 수예요. –는 아직 적지 않은 품목, ‘약’은 앱이 어림한 수, ▼는 기준보다 적은 품목이에요. 조립 가능은 뚜껑과 몸체 중 적은 쪽의 수예요.`}</p>${salesNote()}`;
}

/* ---------- 숫자 적는 표(직접 적기·사진 확인이 함께 씀) ---------- */
// 값은 글자로 다룬다: 개수는 "120", 비율은 "50%"
// u를 주면 그 칸만의 단위 단추(개 ↔ %)가 생긴다
const uBtn = u => `<button type="button" class="uu" data-uu aria-label="${t`단위 바꾸기`}">${u === 'pct' ? '%' : t`개`}</button>`;
const inp = (i, v = '', u = '') => `<span class="box"${v.endsWith('%') ? ' data-u="pct"' : u ? ' data-u="qty"' : ''}><input class="n" type="text" inputmode="numeric" maxlength="7" autocomplete="off" enterkeyhint="next" data-i="${esc(i.id)}" aria-label="${esc(full(i))}" value="${esc(v.replace('%', ''))}">${u ? uBtn(v.endsWith('%') ? 'pct' : 'qty') : '<i>%</i>'}</span>`;
const lastTxt = i => have(i) ? `<span class="last">${t`지난번 ${S[i.id].qty === null ? S[i.id].pct + '%' : num(S[i.id].qty)}`}</span>` : '';
function form(items, v = {}, u = '') {
  const sh = shape(items);
  return (sh.rows.length ? `<table class="t" data-c="${sh.cols.length}"><thead><tr><th></th>${sh.cols.map(c => `<th>${esc(word(c))}</th>`).join('')}</tr></thead><tbody>${sh.rows.map(r => `<tr><td>${label(r.first, nm(r.name))}</td>${r.cells.map(c => `<td class="in">${c ? inp(c, v[c.id]) + lastTxt(c) : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '')
    + sh.lists.map(([s, a]) => `${sh.rows.length || sh.lists.length > 1 ? `<h3>${sh.rows.length && sh.lists.length === 1 ? t`그 밖의 품목` : esc(s)}</h3>` : ''}<table class="t"><tbody>${a.map(i => `<tr><td>${label(i, nm(i.name))}</td><td class="in">${inp(i, v[i.id], u)}${lastTxt(i)}</td></tr>`).join('')}</tbody></table>`).join('');
}
const valOf = (e, u) => { const v = e.value.replace(/\D/g, ''); return v !== '' && (e.closest('.box').dataset.u || u) === 'pct' ? Math.min(100, +v) + '%' : v; };
const readForm = f => Object.fromEntries($$('input.n[data-i]', f).map(e => [e.dataset.i, valOf(e, f.dataset.u)]).filter(x => x[1] !== ''));
const toRow = ([item_id, v]) => v.endsWith('%') ? { item_id, pct: parseInt(v) } : { item_id, qty: +v };
const unitOf = v => Object.values(v).some(x => x.endsWith('%')) ? 'pct' : 'qty';
const unitPick = u => `<div class="f"><span class="l">${t`어떻게 적나요?`}</span>${pick('u', u, [['qty', t`개수`], ['pct', t`% (찬 정도)`]])}</div>`;
const chips = (a, on, key) => `<div class="chips">${a.map(p => `<button type="button" class="chip" data-${key}="${esc(p)}" aria-pressed="${p === on}">${esc(word(p))}</button>`).join('')}</div>`;
const pick = (key, on, opts) => `<div class="pick${opts.length === 3 ? ' c3' : ''}">${opts.map(([v, a, b]) => `<button type="button" data-${key}="${esc(v)}" aria-pressed="${v === on}"><b>${esc(a)}</b>${b ? `<span>${b}</span>` : ''}</button>`).join('')}</div>`;
const whoBox = () => `<label class="f"><span class="l">${t`적는 사람 이름`}</span><input type="text" id="who" maxlength="20" autocomplete="name" value="${esc(mem.get('who'))}"></label>`;
const keepWho = () => { const e = $('#who'); if (e) mem.set('who', e.value.trim()); };
function who() { const v = $('#who').value.trim(); if (!v) { $('#who').focus(); throw new Error(t`이름을 적어 주세요`); } mem.set('who', v); return v; }
// 숫자 칸: 숫자만 남기고, Enter는 저장이 아니라 다음 칸으로
document.addEventListener('input', e => { if (e.target.matches('input.n')) { const v = e.target.value.replace(/\D/g, ''); if (v !== e.target.value) e.target.value = v; } }, true);
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !e.target.matches?.('input.n') || e.isComposing) return;
  e.preventDefault(); const a = $$('input.n', e.target.form).filter(x => x.offsetParent), n = a[a.indexOf(e.target) + 1]; n ? (n.focus(), n.select()) : e.target.blur();
});

/* ---------- 직접 적기 ---------- */
let wStage = mem.get('stage', 'done');
const fixStage = (p, s) => itemsOf(p, s).length ? s : s === 'raw' ? 'done' : 'raw';
const noItems = () => { $('#main').innerHTML = top_('') + `<p class="card">${t`[품목 설정]에서 품목을 먼저 넣어 주세요.`}</p>`; };
function write() {
  const ps = products(); if (!ps.length) return noItems();
  const p = ps.includes(product) ? product : ps[0]; wStage = fixStage(p, wStage);
  const key = 'draft:' + p + ':' + wStage, v = mem.get(key, {}), u = Object.keys(v).length ? unitOf(v) : mem.get('unit', 'qty');
  $('#main').innerHTML = `${top_(t`직접 적기`)}<div class="card">
    <span class="l">${t`제품`}</span>${chips(ps, p, 'wp')}
    <div class="f"><span class="l">${t`무엇을 셌나요?`}</span>${pick('ws', wStage, ['raw', 'done'].filter(s => itemsOf(p, s).length).map(s => [s, stageName(s)]))}</div>${unitPick(u)}${whoBox()}</div>
    <form class="card" id="wf" data-u="${u}"><h2>${esc(word(p))} · ${stageName(wStage)}</h2><p class="sub">${t`센 것만 적으면 돼요. 하나도 없으면 0을 적어 주세요.`}</p>${form(itemsOf(p, wStage), v)}
    <div class="sticky"><button class="btn big">${t`저장하기`}</button></div></form>`;
  const f = $('#wf');
  f.oninput = () => mem.set(key, readForm(f));
  f.onsubmit = async e => {
    e.preventDefault(); const b = $('.btn.big', f);
    try {
      const rows = Object.entries(readForm(f)).map(toRow), w = who();
      if (!rows.length) throw new Error(t`숫자를 하나 이상 적어 주세요`);
      b.disabled = true;
      const r = await api('data', { op: 'count', who: w, source: 'manual', rows });
      mem.set(key, null); setProduct(p); toast(t`${r.saved}개 품목을 저장했어요`); await load(); go('now');
    } catch (x) { b.disabled = false; toast(x.message); }
  };
}

/* ---------- 사진 올리기 ---------- */
const fresh = () => ({ mode: 'auto', stage: '', product: '', same: true, files: [], vals: {}, free: [] });
let P = fresh(), busy = false;
const clearP = () => { P.files.forEach(f => URL.revokeObjectURL(f.url)); P = fresh(); };
function photo() {
  if (P.id) return review();
  const ps = products(); if (!ps.length) return noItems();
  const auto = P.mode === 'auto' && !P.product;
  $('#main').innerHTML = `${top_(t`사진 올리기`)}
  ${D.ai ? '' : `<p class="msg warn" style="margin:0 0 14px">${t`사진을 저절로 알아보는 기능은 아직 켜지 않았어요. 사진을 올리면 보관하고, 숫자는 사진을 보면서 직접 적을 수 있어요.`}</p>`}
  <div class="card"><p>${t`물건이나 손으로 쓴 종이를 찍어 주세요. 어떤 제품인지, 몇 개인지 알아서 읽어요.`}</p>
  <div class="two" style="margin-top:12px">${P.files.length < 4 ? `<label class="drop main"><input type="file" accept="image/*" capture="environment" data-file>${svg('photo')}${t`사진 찍기`}</label><label class="drop"><input type="file" id="file" accept="image/*" multiple data-file>${t`앨범에서 고르기`}</label>` : ''}</div>
  <div class="photos">${P.files.map((f, n) => `<figure><img src="${f.url}" alt="${t`고른 사진 ${n + 1}`}"><button type="button" data-del="${n}">${t`빼기`}</button></figure>`).join('')}</div>
  ${P.files.length > 1 ? `<div class="f"><span class="l">${t`사진 ${P.files.length}장은`}</span>${pick('same', String(P.same), [['true', t`같은 더미`, t`방향만 다르게 찍음`], ['false', t`서로 다른 자리`, t`모두 더해요`]])}</div>` : ''}
  ${whoBox()}
  <p class="f"><button class="btn big" id="up" ${P.files.length && !busy ? '' : 'disabled'}>${busy ? `<span class="spin"></span>${t`올리는 중이에요`}` : D.ai ? t`올리고 알아보기` : t`사진 올리기`}</button></p>
  <p class="how">${t`사진은 4장까지 올릴 수 있어요. 종이는 화면에 꽉 차게, 물건은 통이나 줄이 모두 보이게 찍어 주세요.`}</p>
  <details ${auto ? '' : 'open'}><summary>${t`제품이나 종류를 직접 고르기 (안 골라도 돼요)`}</summary>
  ${chips(ps, P.product, 'pp')}<div class="f">${pick('pm', P.mode, [['sheet', t`손글씨`, t`종이에 적은 숫자`], ['count', t`실물`, t`쌓아 둔 물건`]])}</div></details></div>`;
  $$('[data-file]').forEach(fi => { fi.onchange = () => { keepWho(); for (const f of [...fi.files].slice(0, 4 - P.files.length)) P.files.push({ f, url: URL.createObjectURL(f) }); photo(); }; });
  $('#up').onclick = async () => {
    let w; try { w = who(); } catch (x) { return toast(x.message); }
    $$('#main button,#main input').forEach(e => { e.disabled = true; });
    $('#up').innerHTML = `<span class="spin"></span>${D.ai ? t`사진을 읽고 있어요. 1~2분 걸릴 수 있어요` : t`올리는 중이에요`}`;
    busy = true; const at = P;
    try {
      const files = await shrink(at.files.map(x => x.f));
      const r = await api('photo', { who: w, lang, product: at.product, stage: at.stage, mode: at.mode, same: at.same, files });
      busy = false; at.id = r.id; at.n = files.length; take(at, r);
      if (tab === 'photo') { review(); scrollTo(0, 0); } else toast(t`사진을 올렸어요. [사진 올리기]에서 숫자를 확인해 주세요`);
    } catch (x) { busy = false; if (tab === 'photo' && !$('#login')) photo(); toast(x.message); }
  };
}
// 읽은 결과를 화면에 쓸 값으로 옮긴다
function take(p, r) {
  p.error = r.error || ''; if (!r.result) return;
  const x = p.result = r.result; p.mode = x.kind; p.product = x.product || p.product; p.askCol = x.col_unsure;
  p.ai = Object.fromEntries(x.rows.map(i => [i.item_id, i]));
  // 실물 사진의 어림은 칸에 넣지 않고 참고로만 보여 준다. 손글씨는 사람이 적은 수라 옮겨 적는다
  if (x.kind === 'count') { p.unit = 'qty'; return; }
  p.vals = Object.fromEntries(x.rows.filter(i => (i.qty ?? i.pct) !== null).map(i => [i.item_id, i.qty === null ? i.pct + '%' : String(i.qty)]));
  p.unit = unitOf(p.vals);
}
// 서버가 받을 수 있는 크기(모두 합쳐 4.5MB)에 맞춰 줄인다. full = 읽기용, keep = 보관용
async function shrink(files, refOnly) {
  const LIMIT = 3900000, out = [];
  const b64 = (im, side, q) => {
    const k = Math.min(1, side / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q).split(',')[1];
  };
  for (const f of files) {
    const im = new Image(), u = URL.createObjectURL(f);
    try { im.src = u; await im.decode(); } catch { throw new Error(t`열 수 없는 사진이 있어요. 다른 사진으로 골라 주세요`); }
    if (refOnly) { out.push(b64(im, 800, .75)); URL.revokeObjectURL(u); continue; }
    const keep = b64(im, 1200, .6), room = Math.min(2400000, LIMIT / files.length - keep.length);
    let big; for (const [s, q] of [[2400, .88], [2000, .85], [1700, .8], [1400, .75], [1100, .6], [900, .5]]) { big = b64(im, s, q); if (big.length < room) break; }
    URL.revokeObjectURL(u);
    out.push({ full: big, keep });
  }
  return out;
}
function review() {
  const ps = products(), ai = P.ai || {}, id = encodeURIComponent(P.id), p = P.product, x = P.result;
  const items = p ? itemsOf(p, P.stage) : [], read = items.filter(i => ai[i.id]), rest = items.filter(i => !ai[i.id]), count = P.mode === 'count';
  // 읽은 줄이 모두 한 칸(예: 뚜껑)이면 어느 칸인지 사람이 고를 수 있게 한다
  const cols = [...new Set(items.filter(i => i.col).map(i => i.col))], rc = [...new Set(read.map(i => i.col))], swap = cols.length > 1 && rc.length === 1 && rc[0];
  const other = read.length === 0 && x?.rows.length > 0; // 사람이 제품을 바꿨다
  $('#main').innerHTML = `${top_(t`숫자 확인`, `<button class="btn line" data-a="cancel">${t`나가기`}</button>`)}
  <div class="card">${p ? `<p class="sub">${x ? x.product_sure && x.product === p ? t`이 제품으로 알아봤어요` : t`이 제품이 맞나요?` : t`제품`}</p><h2>${esc(word(p))}</h2>` : `<h2>${t`어떤 제품인가요?`}</h2>`}
  <details ${p && (!x || x.product_sure) ? '' : 'open'}><summary>${p ? t`다른 제품이에요` : t`제품을 골라 주세요`}</summary>${chips(ps, p, 'rp')}</details>
  <div class="photos">${Array.from({ length: P.n }, (_, n) => `<a href="/api/photo?id=${id}&n=${n}" target="_blank" rel="noopener"><img src="/api/photo?id=${id}&n=${n}" alt="${t`올린 사진 ${n + 1}`}"></a>`).join('')}</div>
  ${P.error ? `<p class="msg warn">${esc(tr(P.error))}</p>` : x ? `<p class="msg">${esc(x.summary)}</p>` : ''}
  ${x?.unmatched?.length ? `<p class="msg warn">${t`목록에 없는 것: ${esc(x.unmatched.join(', '))}`}</p>` : ''}
  ${D.ai ? `<p style="margin-top:12px"><button class="btn${other ? '' : ' line'}" data-a="reread">${other ? t`이 제품으로 다시 읽기` : x ? t`다시 읽기` : t`숫자 읽기`}</button></p>` : ''}</div>
  ${`<form class="card" id="rf" data-u="${P.unit || 'qty'}">
  ${swap ? `<div><span class="l">${t`이 숫자는 무엇의 재고인가요?`}</span>${pick('col', P.askCol ? '' : swap, cols.map(c => [c, word(c)]))}</div>` : ''}
  ${count || !p ? '' : unitPick(P.unit || 'qty')}${count ? `<p class="msg" style="margin:0">${t`사진에서 읽은 수는 참고예요. 여기에 직접 적은 수가 최종 재고가 돼요. 어림잡은 수를 적어도 괜찮아요.`}</p>` : ''}${whoBox()}
  ${count || !read.length ? freeBox() : ''}
  ${read.length ? `<h3>${count ? t`사진에서 찾은 품목` : t`읽은 숫자`}</h3><p class="sub">${count ? t`맞는 품목만 수를 적어 주세요. 비워 두면 저장하지 않아요.` : t`사진과 같은지 보고, 다르면 고쳐 주세요.`}</p>
  <table class="t"><tbody>${read.map(i => {
    const r = ai[i.id], bad = r.confidence === '낮음' || (r.qty ?? r.pct) === null;
    return `<tr><td><span class="nm">${sw(i)}<span>${esc(full(i))}</span>${r.confidence === '높음' && !bad ? '' : `<span class="tag ${bad ? 'bad' : 'warn'}">${bad ? t`꼭 확인` : t`확인`}</span>`}</span>
    ${count && (r.qty ?? r.pct) !== null ? `<div class="guess">${t`앱 어림 약 ${r.qty === null ? r.pct + '%' : num(r.qty)}`} <button type="button" class="use" data-use="${esc(i.id)}">${t`이 수 넣기`}</button></div>` : ''}${bad || count ? `<div class="how">${r.low !== null && r.high !== null && r.low !== r.high ? t`${num(r.low)}~${num(r.high)} 사이.` + ' ' : ''}${esc(r.how)}</div>` : ''}${count ? `<label class="chk"><input type="checkbox" data-v="${esc(i.id)}" ${P.hand2?.includes(i.id) ? 'checked' : ''}>${t`하나씩 정확히 셌어요 (선택)`}</label>` : ''}</td><td class="in">${inp(i, P.vals[i.id], count ? 'qty' : '')}${lastTxt(i)}</td></tr>`;
  }).join('')}</tbody></table>` : ''}
  ${rest.length ? (read.length ? `<details><summary>${t`사진에서 못 찾은 품목 ${rest.length}개 적기`}</summary>${form(rest, P.vals, count ? 'qty' : '')}</details>` : `<h3>${t`사진을 보고 적기`}</h3>${form(rest, P.vals, count ? 'qty' : '')}`) : ''}
  ${count || !read.length ? '' : freeBox()}
  <label class="chk" style="margin-top:12px"><input type="checkbox" id="asref">${t`이 사진을 제품 본보기로 기억하기`}</label>
  <div class="sticky"><button class="btn big">${t`확인했어요. 저장하기`}</button></div></form>`}`;
  freeList();
  const f = $('#rf'); if (!f) return;
  f.onsubmit = async e => {
    e.preventDefault(); const b = $('.btn.big', f);
    try {
      if (swap && P.askCol) { $('[data-col]').scrollIntoView({ block: 'center' }); throw new Error(t`무엇의 재고인지 먼저 골라 주세요`); }
      const w = who(), hand = new Set($$('[data-v]', f).filter(c => c.checked).map(c => c.dataset.v));
      const own = await freeRows(f); if (!own) return;
      const rows = Object.entries({ ...readForm(f), ...own }).map(toRow).map(r => ({ ...r, ai_qty: ai[r.item_id]?.qty ?? null, verified: !count || !ai[r.item_id] || hand.has(r.item_id) }));
      if (!rows.length) throw new Error(t`숫자를 하나 이상 적어 주세요`);
      b.disabled = true;
      const r = await api('data', { op: 'count', who: w, source: count ? 'photo' : 'sheet', photo_id: P.id, product: p || D.items.find(i => i.id === rows[0].item_id).product, rows });
      let note = ''; if ($('#asref').checked) await api('data', { op: 'ref_add', product: p || D.items.find(i => i.id === rows[0].item_id).product, photo_id: P.id }).catch(x => { note = ' ' + x.message; });
      setProduct(p || D.items.find(i => i.id === rows[0].item_id).product); clearP(); toast(t`${r.saved}개 품목을 저장했어요` + note); await load(); go('now');
    } catch (x) { b.disabled = false; toast(x.message); }
  };
}
// 화면을 다시 그리기 전에 적던 값을 챙긴다
function stash() { keepWho(); const f = $('#rf'); if (f) { P.vals = readForm(f); P.unit = f.dataset.u; P.free = readFree(f); P.hand2 = $$('[data-v]', f).filter(c => c.checked).map(c => c.dataset.v); } }

/* 제품과 품목 이름을 직접 적는 줄. 목록에 없는 이름이면 물어보고 새 품목으로 만든다 */
const same = (a, b) => a.replace(/\s/g, '').toLowerCase() === b.replace(/\s/g, '').toLowerCase();
const findP = s => products().find(p => same(p, s) || same(word(p), s)) || s;
const freeRow = (r, n) => `<div class="free" data-n="${n}"><input type="text" data-fp list="fpl" maxlength="30" aria-label="${t`제품`}" placeholder="${t`제품`}" value="${esc(r.p)}"><input type="text" data-fn list="fnl${n}" maxlength="40" aria-label="${t`품목 이름`}" placeholder="${t`품목 이름 (예: 빨강 카드)`}" value="${esc(r.n)}"><datalist id="fnl${n}"></datalist>
  <span class="box" data-u="${r.v.endsWith('%') || r.u === 'pct' ? 'pct' : 'qty'}"><input class="n" data-fq type="text" inputmode="numeric" maxlength="7" autocomplete="off" aria-label="${t`개수`}" placeholder="${t`개수`}" value="${esc(r.v.replace('%', ''))}">${uBtn(r.v.endsWith('%') || r.u === 'pct' ? 'pct' : 'qty')}</span><button type="button" class="btn line" data-fdel="${n}">${t`빼기`}</button></div>`;
function freeBox() {
  if (!P.free.length) P.free = [{ p: P.product ? word(P.product) : '', n: '', v: '' }];
  return `<h3>${t`제품과 개수 직접 적기`}</h3><p class="sub">${t`이름을 적거나 목록에서 고르세요. 목록에 없는 이름도 적을 수 있어요.`}</p><datalist id="fpl">${products().map(p => `<option value="${esc(word(p))}">`).join('')}</datalist>
  <div id="free">${P.free.map(freeRow).join('')}</div><button type="button" class="btn line" data-a="addfree">${t`한 줄 더 적기`}</button>`;
}
function freeList() { $$('.free').forEach(e => { const p = findP($('[data-fp]', e).value.trim()); $('datalist', e).innerHTML = itemsOf(p).map(i => `<option value="${esc(full(i))}">`).join(''); }); }
const readFree = f => $$('.free', f).map(e => ({ p: $('[data-fp]', e).value.trim(), n: $('[data-fn]', e).value.trim(), v: valOf($('[data-fq]', e), ''), u: $('.box', e).dataset.u }));
async function freeRows(f) {
  const a = readFree(f).filter(r => r.n || r.v), out = {}, made = [];
  for (const r of a) {
    if (!r.p || !r.n || !r.v) throw new Error(t`직접 적은 줄에 제품, 품목 이름, 개수를 모두 적어 주세요`);
    r.p = findP(r.p); r.i = itemsOf(r.p).find(i => same(full(i), r.n) || same(i.name + i.col, r.n));
    if (!r.i && !made.some(m => m.p === r.p && same(m.n, r.n))) made.push(r);
  }
  if (new Set(a.map(r => r.i?.id || r.p + '|' + r.n.replace(/\s/g, '').toLowerCase())).size < a.length) throw new Error(t`같은 품목을 두 번 적었어요. 한 줄로 합쳐 주세요`);
  if (made.length && !confirm(t`목록에 없는 이름이에요. 새 품목으로 만들까요?` + '\n' + made.map(r => `${word(r.p)} · ${r.n}`).join('\n'))) return null;
  for (const r of made) { const item = { product: r.p, stage: 'raw', name: r.n, col: '', unit: '개', color: '', reorder: null, hint: '', active: true }; r.i = { ...item, full_qty: null, part: '', id: (await api('data', { op: 'item', item })).id }; D.items.push(r.i); }
  for (const r of a) out[r.i.id] = r.v;
  return out;
}
document.addEventListener('change', e => { if (e.target.matches('[data-fp]')) freeList(); });
function setCol(c) {
  stash(); const items = itemsOf(P.product, P.stage), move = {};
  for (const id of Object.keys(P.ai)) { const i = items.find(x => x.id === id), to = i && items.find(x => x.name === i.name && x.col === c); if (to) move[id] = to.id; }
  const swap = o => Object.fromEntries([...Object.entries(o).filter(([k]) => !move[k] && !Object.values(move).includes(k)), ...Object.entries(o).filter(([k]) => move[k]).map(([k, v]) => [move[k], v])]);
  P.ai = swap(P.ai); P.vals = swap(P.vals); P.askCol = false; review();
}
async function reread(btn) {
  stash(); const at = P; btn.disabled = true; btn.innerHTML = `<span class="spin"></span>${t`사진을 읽고 있어요. 1~2분 걸릴 수 있어요`}`;
  const fixed = at.result && at.product !== at.result.product ? at.product : at.result ? '' : at.product;
  let r; try { r = await api('photo', { reread: at.id, lang, product: fixed || at.hand || '', stage: at.stage, mode: 'auto' }); } catch (x) { r = { error: x.message }; }
  take(at, r);
  if (P === at && tab === 'photo' && !$('#login')) review();
}

/* ---------- 기록 ---------- */
async function log() {
  $('#main').innerHTML = `${top_(t`기록`)}<p class="sub">${t`불러오는 중이에요…`}</p>`;
  const h = await api('data?history=1'); if (tab !== 'log') return;
  const I = Object.fromEntries(D.items.map(i => [i.id, i])), g = new Map();
  for (const c of h.counts) { const k = c.at + c.who + c.source; if (!g.has(k)) g.set(k, []); g.get(k).push(c); }
  const wait = h.photos.filter(p => !p.saved);
  $('#main').innerHTML = `${top_(t`기록`)}
  ${wait.length ? `<div class="card"><h2 style="margin-bottom:8px">${t`숫자를 아직 저장하지 않은 사진`}</h2>${wait.map(p => `<button class="item" data-open="${esc(p.id)}"><span>${time(p.at)} <b>${esc(p.who)}</b><br><span class="sub">${esc([p.product && word(p.product), srcName(p.mode)].filter(Boolean).join(' · '))}</span></span><span class="tag warn">${t`이어서 적기`}</span></button>`).join('')}</div>` : ''}
  <div class="card"><h2 style="margin-bottom:8px">${t`저장한 기록`}</h2>${g.size ? [...g.values()].map(a => {
    const c = a[0], ps = [...new Set(a.map(x => I[x.item_id]?.product))];
    a.sort((x, y) => (I[x.item_id]?.sort ?? 0) - (I[y.item_id]?.sort ?? 0));
    return `<details class="log"><summary><span>${time(c.at)} <b>${esc(c.who)}</b><br><span class="sub">${esc(ps.map(word).join(', '))} · ${t`${a.length}개 품목`}</span></span><span class="tag">${srcName(c.source)}</span></summary><div class="d">
    ${c.photo_id ? `<p style="margin-bottom:6px"><a href="/api/photo?id=${encodeURIComponent(c.photo_id)}&n=0" target="_blank" rel="noopener">${t`올린 사진 보기`}</a></p>` : ''}
    <table class="t"><tbody>${a.map(x => `<tr><td>${label(I[x.item_id] || {}, I[x.item_id] ? full(I[x.item_id]) : x.item_id)}</td><td><span class="q">${x.source === 'photo' && !x.verified ? `<small>${t`약`} </small>` : ''}${x.qty === null ? x.pct + '%' : num(x.qty)}</span></td><td class="w"><span class="when">${x.ai_qty !== null && x.ai_qty !== x.qty ? t`읽은 수 ${num(x.ai_qty)}` : ''}</span></td></tr>`).join('')}</tbody></table></div></details>`;
  }).join('') : `<p class="sub">${t`아직 기록이 없어요.`}</p>`}</div>
  ${D.skill.length ? `<div class="card"><h2>${t`사진 어림 실력`}</h2><p class="sub">${t`직접 센 수와 사진 어림의 차이예요. 작을수록 정확해요.`}</p><table class="t"><tbody>${D.skill.map(s => `<tr><td>${esc(word(s.product))}</td><td><span class="q">${t`평균 ${s.diff}% 차이`}</span></td><td class="w"><span class="when">${t`${s.n}번 비교`}</span></td></tr>`).join('')}</tbody></table></div>` : ''}`;
}
async function openPhoto(id) {
  try {
    const p = await api('photo?id=' + encodeURIComponent(id)); clearP();
    Object.assign(P, { id, n: p.n, mode: p.mode, stage: p.stage, product: p.product }); take(P, { result: p.result }); go('photo');
  } catch (x) { toast(x.message); }
}

/* ---------- 품목 설정 ---------- */
function set() {
  const ps = [...new Set(D.items.map(i => i.product))], p = ps.includes(product) ? product : ps[0], a = D.items.filter(i => i.product === p), refs = D.refs.filter(r => r.product === p);
  const groups = [...new Set(a.filter(i => i.col && i.active).map(i => i.col))];
  $('#main').innerHTML = `${top_(t`품목 설정`)}
  <div class="card">${chips(ps, p, 'sp')}</div>
  <div class="card"><h2>${t`본보기 사진`} <span class="tag">${refs.length}/60</span></h2><p class="sub">${t`이 제품이 어떻게 생겼는지 보여 주는 사진이에요. 많이 넣을수록 사진만 보고 잘 알아봐요. 한 번에 여러 장을 고를 수 있고, 60장까지 넣을 수 있어요.`}</p>
  <div class="photos">${refs.map(r => `<figure><img src="/api/photo?ref=${encodeURIComponent(r.id)}" alt="${t`본보기 사진`}" loading="lazy"><button type="button" data-refdel="${esc(r.id)}">${t`지우기`}</button><figcaption class="how">${esc(r.note)}</figcaption></figure>`).join('')}</div>
  ${refs.length < 60 ? `<label class="f"><span class="l">${t`사진 설명 (선택)`}</span><input type="text" id="refnote" maxlength="200" placeholder="${t`예: 빨강 뚜껑 앞면`}"></label><label class="drop" style="min-height:60px;margin-top:8px"><input type="file" accept="image/*" multiple id="reffile">${t`본보기 사진 넣기`}</label>` : ''}</div>
  ${groups.length ? `<form class="card" id="ff"><h2>${t`가득 찼을 때 개수`}</h2><p class="sub">${t`%로 적은 재고를 개수로 바꿀 때 써요. 통 하나가 100%일 때 몇 개인지 적어 주세요.`}</p><table class="t"><tbody>${groups.map(c => { const v = [...new Set(a.filter(i => i.col === c && i.active).map(i => i.full_qty))]; return `<tr><td>${esc(word(c))}</td><td class="in"><input class="n" type="text" inputmode="numeric" maxlength="7" data-full="${esc(c)}" aria-label="${esc(word(c))}" value="${v.length === 1 ? v[0] ?? '' : ''}"></td></tr>`; }).join('')}</tbody></table><button class="btn line" style="margin-top:10px">${t`저장하기`}</button></form>` : ''}
  <div class="card"><div class="head"><div><h2>${t`품목`}</h2></div><button class="btn" data-edit="">${t`품목 더하기`}</button></div><p class="sub" style="margin-top:6px">${t`품목을 누르면 이름, 발주 기준, 사진 읽을 때 참고할 글을 바꿀 수 있어요. 발주 기준은 2023년 표에서 가져온 값이 많아 확인이 필요해요.`}</p>
  ${['raw', 'done'].map(s => { const l = a.filter(i => i.stage === s); return l.length ? `<h3>${stageName(s)}</h3>${l.map(i => `<button class="item" data-edit="${esc(i.id)}">${sw(i)}<span>${esc(full(i))}${i.active ? '' : ` <span class="tag">${t`숨김`}</span>`}</span><span class="when">${limit(i) || t`기준 없음`}</span></button>`).join('')}` : ''; }).join('')}</div>`;
  const rf = $('#reffile');
  if (rf) rf.onchange = async () => {
    if (!rf.files[0]) return; rf.disabled = true;
    const fs = [...rf.files], note = $('#refnote').value; let n = 0, err = '';
    for (const f of fs) {
      toast(t`${fs.length}장 중 ${n + 1}장째 올리는 중이에요`);
      try { const [data] = await shrink([f], true); await api('data', { op: 'ref_add', product: p, note, data }); n++; } catch (x) { err = x.message; break; }
    }
    await load().catch(() => {}); if (tab === 'set') set(); toast((n ? t`${n}장을 저장했어요` : '') + (err ? ' ' + err : ''));
  };
  const ff = $('#ff');
  if (ff) ff.onsubmit = async e => {
    e.preventDefault();
    try { await api('data', { op: 'full', product: p, cols: Object.fromEntries($$('[data-full]', ff).map(x => [x.dataset.full, x.value])) }); await load(); set(); toast(t`저장했어요`); } catch (x) { toast(x.message); }
  };
}
function edit(id) {
  const i = D.items.find(x => x.id === id) || { product: product || '', stage: 'raw', name: '', col: '', unit: '개', color: '', reorder: null, full_qty: null, hint: '', part: '', active: true }, d = $('#dlg');
  const bare = i.name.replace(/^\d+\.? /, '');
  const f = (k, l, v, x = '') => `<label class="f"><span class="l">${l}</span><input type="text" name="${k}" value="${esc(v ?? '')}" ${x}></label>`;
  d.innerHTML = `<form><h2>${id ? t`품목 고치기` : t`품목 더하기`}</h2>
  ${f('product', t`제품`, i.product, 'required maxlength="30" list="pl"')}<datalist id="pl">${products().map(p => `<option value="${esc(p)}">`).join('')}</datalist>
  <label class="f"><span class="l">${t`종류`}</span><select name="stage"><option value="raw">${stageName('raw')}</option><option value="done" ${i.stage === 'done' ? 'selected' : ''}>${stageName('done')}</option></select></label>
  ${f('name', t`품목 이름 (한국어)`, i.name, 'required maxlength="40"')}${f('ru', t`품목 이름 (러시아어)`, D.terms[bare], 'maxlength="80" lang="ru"')}
  <div class="two">${f('col', t`칸 이름 (선택)`, i.col, `maxlength="20" placeholder="${t`예: 뚜껑`}"`)}${f('unit', t`단위`, i.unit, 'maxlength="10"')}
  ${f('reorder', t`발주 기준`, i.reorder, 'inputmode="numeric" maxlength="7"')}${f('full_qty', t`가득 찼을 때 개수`, i.full_qty, 'inputmode="numeric" maxlength="7"')}</div>
  ${f('part', t`구성품 묶음 (선택)`, i.part, `maxlength="30" list="ptl" placeholder="${t`예: 포장`}"`)}<datalist id="ptl">${[...new Set(D.items.map(x => x.part).filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist>
  ${f('color', t`색 (선택)`, i.color, 'maxlength="7" placeholder="#D2041C" pattern="#[0-9a-fA-F]{6}"')}
  <label class="f"><span class="l">${t`사진 읽을 때 참고할 글 (선택)`}</span><textarea name="hint" maxlength="300" rows="3" placeholder="${t`예: 파란 통 하나에 500개`}">${esc(i.hint)}</textarea></label>
  <label class="chk" style="margin-top:12px"><input type="checkbox" name="active" ${i.active ? 'checked' : ''}>${t`화면에 보이기`}</label>
  <div class="btns" style="margin-top:14px"><button class="btn">${t`저장하기`}</button><button type="button" class="btn line" data-a="close">${t`닫기`}</button></div></form>`;
  d.showModal();
  $('form', d).onsubmit = async e => {
    e.preventDefault(); const fm = e.target, v = Object.fromEntries(new FormData(fm)), n = s => s.replace(/\D/g, '');
    try {
      await api('data', { op: 'item', item: { ...v, reorder: n(v.reorder), full_qty: n(v.full_qty), id: id || undefined, active: fm.active.checked } });
      setProduct(v.product.trim()); d.close(); toast(t`저장했어요`); await load(); set();
    } catch (x) { toast(x.message); }
  };
}

/* ---------- 이미지로 저장 ---------- */
function draw(p) {
  const it = itemsOf(p), sh = shape(it), su = sums(sh), block = isBlock(sh.cols), max = maxOf(sh);
  const W = 1080, M = 48, RH = 56, F = '"Pretendard","Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif';
  const H = 160 + (su ? 130 : 0) + (sh.rows.length ? 64 + sh.rows.length * RH : 0) + sh.lists.reduce((a, [, l]) => a + 70 + l.length * RH, 0) + 76;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const T = (s, X, Y, z = 28, o = {}) => { x.font = `${o.w || 400} ${z}px ${F}`; x.fillStyle = o.c || '#1f2328'; x.textAlign = o.a || 'left'; x.textBaseline = 'middle'; x.fillText(s, X, Y, o.m); };
  const line = (Y, col = '#efede6') => { x.fillStyle = col; x.fillRect(M, Y, W - 2 * M, 2); };
  const box = (X, Y, w, h, r, col, edge) => { x.beginPath(); x.roundRect(X, Y, w, h, r); x.fillStyle = col; x.fill(); if (edge) { x.strokeStyle = 'rgba(0,0,0,.2)'; x.lineWidth = 1.5; x.stroke(); } };
  const put = (i, X, Y) => {
    const h = have(i); if (!h) return T('–', X, Y, 29, { a: 'right', c: '#8b877c' });
    const low = isLow(i); T((h.est && h.n !== null ? t`약` + ' ' : '') + text(h) + (low ? ' ▼' : ''), X, Y, 29, { a: 'right', w: 700, c: low ? '#b3261e' : '#1f2328' });
  };
  box(0, 0, W, H, 0, '#fff');
  T(t`${word(p)} 재고`, M, 64, 46, { w: 700, m: W - 2 * M });
  T(`${new Date().toLocaleDateString(ru() ? 'ru-RU' : 'ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' })}  ·  ${lastOf(it)}`, M, 118, 26, { c: '#646a72', m: W - 2 * M });
  let y = 160;
  if (su) {
    const w = (W - 2 * M) / su.length; box(M, y, W - 2 * M, 106, 14, '#f6f5f1');
    su.forEach(([k, v], n) => { const X = M + w * (n + .5); T(v === null ? '–' : num(v), X, y + 40, 38, { a: 'center', w: 700 }); T(k, X, y + 80, 24, { a: 'center', c: '#646a72', m: w - 10 }); });
    y += 130;
  }
  if (sh.rows.length) {
    const cols = [...sh.cols.map(word), ...(block ? [t`조립 가능`] : [])], L = 300, w = (W - 2 * M - L) / cols.length, bw = Math.min(150, w - 40);
    cols.forEach((k, n) => T(k, M + L + w * (n + 1), y + 26, 24, { a: 'right', c: '#646a72', w: 600, m: w - 12 })); y += 54; line(y - 2, '#1f2328');
    for (const r of sh.rows) {
      const cy = y + RH / 2, sx = r.first.color ? 46 : 0; if (sx) box(M, cy - 16, 32, 32, 7, r.first.color, true);
      T(nm(r.name), M + sx, cy, 29, { m: L - sx - 6 });
      r.cells.forEach((i, n) => {
        if (!i) return; const X = M + L + w * (n + 1), h = have(i); put(i, X, cy - 8);
        box(X - bw, cy + 13, bw, 9, 4, '#efede6'); const k = !h ? 0 : h.n === null ? h.pct / 100 : max ? h.n / max : 0; if (k) box(X - bw, cy + 13, Math.max(6, bw * k), 9, 4, i.color || '#7b93b3', true);
      });
      if (block) { const m = canMake(r, sh.cols); T(m === null ? '–' : num(m), W - M, cy, 29, { a: 'right', w: m === null ? 400 : 700, c: m === null ? '#8b877c' : '#1f2328' }); }
      y += RH; line(y - 1);
    }
    y += 10;
  }
  for (const [s, l] of sh.lists) {
    T(s, M, y + 38, 26, { w: 700, c: '#646a72' }); y += 66; line(y - 2, '#1f2328');
    for (const i of l) { const cy = y + RH / 2; T(nm(i.name), M, cy, 29, { m: 560 }); put(i, W - M - 210, cy); T(limit(i), W - M, cy, 24, { a: 'right', c: '#646a72', m: 190 }); y += RH; line(y - 1); }
    y += 4;
  }
  T(t`– 아직 적지 않음     약 앱이 어림한 수     ▼ 기준보다 적음`, M, H - 36, 22, { c: '#646a72' });
  return c;
}
async function image(p) {
  const blob = await new Promise(r => draw(p).toBlob(r, 'image/png')), name = `${word(p).replace(/[^\p{L}\p{N}.]+/gu, '_')}_${t`재고`}_${new Date(Date.now() + 324e5).toISOString().slice(0, 10)}.png`;
  const file = new File([blob], name, { type: 'image/png' }), url = URL.createObjectURL(blob), d = $('#dlg'), can = navigator.canShare?.({ files: [file] });
  d.innerHTML = `<h2>${t`${esc(word(p))} 재고 그림`}</h2><p class="sub">${t`휴대폰에서는 그림을 길게 눌러도 저장돼요.`}</p><div class="btns" style="margin-top:10px">${can ? `<button class="btn" id="sh">${t`카톡 등으로 보내기`}</button>` : ''}<a class="btn${can ? ' line' : ''}" style="text-decoration:none" href="${url}" download="${esc(name)}">${t`저장하기`}</a><button class="btn line" data-a="close">${t`닫기`}</button></div><img src="${url}" alt="${t`${esc(word(p))} 재고 그림`}">`;
  if (can) $('#sh').onclick = () => navigator.share({ files: [file] }).catch(() => {});
  d.addEventListener('close', () => setTimeout(() => URL.revokeObjectURL(url), 5000), { once: true }); d.showModal();
}

/* ---------- 빈 재고표 인쇄 ---------- */
function askPrint(p) {
  const st = ['raw', 'done'].filter(s => itemsOf(p, s).length), d = $('#dlg');
  if (st.length === 1) return printSheet(p, st[0]);
  d.innerHTML = `<h2>${t`${esc(word(p))} 빈 재고표`}</h2><p class="sub" style="margin-bottom:12px">${t`무엇을 셀 표인가요? A4 한 장으로 나와요.`}</p><div class="pick c3">${[...st.map(s => [s, stageName(s)]), ['', t`둘 다`]].map(([v, l]) => `<button data-sheet="${v}" data-of="${esc(p)}"><b>${l}</b></button>`).join('')}</div><p class="f"><button class="btn line" data-a="close">${t`닫기`}</button></p>`;
  d.showModal();
}
function printSheet(p, stage) {
  if ($('#dlg').open) $('#dlg').close();
  const sh = shape(itemsOf(p, stage)), n = sh.rows.length + sh.lists.reduce((a, [, l]) => a + l.length, 0), heads = (sh.rows.length ? 1 : 0) + sh.lists.length;
  const h = Math.min(14, (272 - 48 - heads * 13) / n).toFixed(2), wide = ru() && sh.lists.length && sh.cols.length < 3;
  $('#sheet').innerHTML = `<h1>${stage ? t`${esc(word(p))} ${stageName(stage)} 재고표` : t`${esc(word(p))} 재고표`}</h1><div class="m"><span>${t`날짜`}</span><span>${t`이름`}</span></div><p class="g">${t`숫자는 칸 안에 크게 하나만 적어 주세요. %로 적어도 돼요(예: 50%). 하나도 없으면 0, 세지 않았으면 비워 두세요.`}</p><div style="--h:${h}mm;--w:${wide ? 88 : sh.cols.length > 2 ? (ru() ? 56 : 48) : 62}mm">
  ${sh.rows.length ? `<table><thead><tr><th>${t`품목`}</th>${sh.cols.map(c => `<th>${esc(word(c))}</th>`).join('')}</tr></thead><tbody>${sh.rows.map(r => `<tr><td>${label(r.first, nm(r.name))}</td>${r.cells.map(c => `<td${c ? '' : ' class="x"'}></td>`).join('')}</tr>`).join('')}</tbody></table>` : ''}
  ${sh.lists.map(([s, l]) => `<table><thead><tr><th>${esc(s)}</th><th>${t`수량`}</th></tr></thead><tbody>${l.map(i => `<tr><td>${label(i, nm(i.name))}</td><td></td></tr>`).join('')}</tbody></table>`).join('')}</div>`;
  window.print();
}

/* ---------- 움직임 ---------- */
const VIEW = { now, photo, write, log, set };
function go(k) {
  tab = k; $('#nav').hidden = false; document.documentElement.lang = lang; document.title = t`재고 관리`;
  $('#nav').innerHTML = [['now', t`재고 현황`], ['photo', t`사진 올리기`], ['write', t`직접 적기`], ['log', t`기록`], ['set', t`품목 설정`]].map(([v, l]) => `<button data-t="${v}" ${v === k ? 'aria-current="page"' : ''}>${svg(v)}${l}</button>`).join('');
  Promise.resolve(VIEW[k]()).catch(x => toast(x.message)); scrollTo(0, 0);
}
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return; const a = b.dataset;
  if ('t' in a) { stash(); if (a.t === 'now') await load().catch(x => toast(x.message)); if (!$('#login')) go(a.t); }
  else if ('p' in a) { setProduct(a.p); now(); }
  else if ('wp' in a) { keepWho(); setProduct(a.wp); write(); }
  else if ('ws' in a) { keepWho(); wStage = a.ws; mem.set('stage', wStage); write(); }
  else if ('u' in a) {
    const f = $('#wf') || $('#rf'); f.dataset.u = a.u; if (f.id === 'wf') { mem.set('unit', a.u); f.oninput(); } else P.unit = a.u;
    $$('.box[data-u]', f).forEach(x => { if (!$('.uu', x)) delete x.dataset.u; });
    $$('[data-u]', b.parentElement).forEach(x => x.setAttribute('aria-pressed', x === b));
  }
  else if ('uu' in a) { const x = b.parentElement, k = x.dataset.u === 'pct' ? 'qty' : 'pct'; x.dataset.u = k; b.textContent = k === 'pct' ? '%' : t`개`; }
  else if ('use' in a) { const r = P.ai[a.use], x = $(`#rf input[data-i="${CSS.escape(a.use)}"]`), o = x.closest('.box'), k = r.qty === null ? 'pct' : 'qty'; x.value = r.qty ?? r.pct; o.dataset.u = k; $('.uu', o).textContent = k === 'pct' ? '%' : t`개`; }
  else if ('fix' in a) fix(a.fix);
  else if ('fdel' in a) { stash(); P.free.splice(+a.fdel, 1); review(); }
  else if (a.a === 'addfree') { stash(); P.free.push({ p: P.free.at(-1)?.p || '', n: '', v: '' }); const y = scrollY; review(); scrollTo(0, y); $$('[data-fn]').at(-1).focus({ preventScroll: true }); }
  else if ('pm' in a) { keepWho(); P.mode = P.mode === a.pm ? 'auto' : a.pm; photo(); }
  else if ('pp' in a) { keepWho(); P.product = P.product === a.pp ? '' : a.pp; photo(); }
  else if ('same' in a) { keepWho(); P.same = a.same === 'true'; photo(); }
  else if ('del' in a) { keepWho(); URL.revokeObjectURL(P.files[a.del].url); P.files.splice(a.del, 1); photo(); }
  else if ('rp' in a) { stash(); P.product = P.hand = a.rp; review(); }
  else if ('col' in a) setCol(a.col);
  else if ('sp' in a) { setProduct(a.sp); set(); }
  else if ('refdel' in a) { if (!confirm(t`이 본보기 사진을 지울까요? 되돌릴 수 없어요.`)) return; try { await api('data', { op: 'ref_del', id: a.refdel }); await load(); set(); } catch (x) { toast(x.message); } }
  else if ('edit' in a) edit(a.edit);
  else if ('open' in a) openPhoto(a.open);
  else if ('img' in a) image(a.img);
  else if ('print' in a) askPrint(a.print);
  else if ('sheet' in a) printSheet(a.of, a.sheet);
  else if (a.a === 'lang') { stash(); lang = ru() ? 'ko' : 'ru'; mem.set('lang', lang); if ($('#login')) login(); else go(tab); }
  else if (a.a === 'close') $('#dlg').close();
  else if (a.a === 'cancel') { clearP(); photo(); toast(t`사진은 [기록]에 남아 있어요`); }
  else if (a.a === 'reread') reread(b);
});
// 다른 사람이 저장한 것도 보이게, 이 화면으로 돌아오면 다시 불러온다
document.addEventListener('visibilitychange', () => { if (!document.hidden && D && tab === 'now' && !$('#login') && !$('#dlg').open) load().then(() => { if (tab === 'now') now(); }).catch(() => {}); });
$('#dlg').addEventListener('close', () => { $('#dlg').innerHTML = ''; });
async function start() { await load(); go('now'); }
// 전용 링크(#k=열쇠)로 열면 비밀번호 없이 바로 들어간다
const linkKey = /^#k=([\w-]{32,})$/.exec(location.hash)?.[1];
api('login').then(r => r.ok || !linkKey ? r : api('login', { key: linkKey }).catch(x => (toast(x.message), { ok: false }))).then(r => r.ok ? start() : login()).catch(x => { $('#main').innerHTML = `<p class="card">${esc(x.message)}</p>`; });
