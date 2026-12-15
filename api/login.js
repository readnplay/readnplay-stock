import { authed, checkPin, checkKey, setLogin, meter } from './_lib.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') return res.json({ ok: authed(req) });
  if (req.method !== 'POST') return res.status(405).end();
  if (req.body?.key) { // 전용 링크로 열기
    if (!checkKey(req.body.key)) return res.status(401).json({ error: '링크가 바뀌었어요. 새 링크를 받아 주세요' });
    setLogin(res);
    return res.json({ ok: true });
  }
  const hour = new Date().toISOString().slice(0, 13);
  const ip = String(req.headers['x-real-ip'] || 'local');
  if (checkPin(req.body?.pin ?? '')) {
    // 맞는 비밀번호라도 같은 곳에서 많이 틀린 뒤라면 막는다(무작위 대입 방지)
    const { q } = await import('./_lib.js');
    const [r] = await q('select n from meter where k=$1', [`fail:${hour}:${ip}`]);
    if (r && r.n >= 10) return res.status(429).json({ error: '많이 틀려서 잠시 잠겼어요. 1시간 뒤에 다시 해 주세요' });
    setLogin(res);
    return res.json({ ok: true });
  }
  const ok = await meter(`fail:${hour}:${ip}`, 10);
  res.status(ok ? 401 : 429).json({ error: ok ? '비밀번호가 달라요' : '많이 틀려서 잠시 잠겼어요. 1시간 뒤에 다시 해 주세요' });
}
