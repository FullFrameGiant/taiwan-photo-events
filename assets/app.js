'use strict';
/* 台灣拍照活動追蹤：資料來自 data/events.json（人工整理）、
   data/auto.json（每月 1、15 號自動抓取）、data/clubs.json（學會活動核對） */

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safe = u => /^https?:\/\//i.test(u || '') ? esc(u) : '';
const CATS = { folk: '民俗', light: '燈光夜景', flower: '花季', nature: '自然生態', sky: '星空', firework: '煙火' };
const REGIONS = ['北', '中', '南', '東', '離島'];
const KINDS = { outing: '外拍', contest: '比賽徵件', talk: '講座展覽' };
const WK = '日一二三四五六';

/* ---------- 日期（一律用 YYYY-MM-DD 字串，以台灣時間為準） ---------- */
const iso = t => new Date(t).toISOString().slice(0, 10);
const ms = d => Date.parse(d + 'T00:00:00Z');
const add = (d, n) => iso(ms(d) + n * 864e5);
const diff = (a, b) => Math.round((ms(b) - ms(a)) / 864e5);
const wd = d => new Date(ms(d)).getUTCDay();
const [Y, M, D] = [d => +d.slice(0, 4), d => +d.slice(5, 7), d => +d.slice(8)];
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const wkCls = d => wd(d) === 0 ? 'sun' : wd(d) === 6 ? 'sat' : '';
const mdw = d => `${M(d)}/${D(d)}（${WK[wd(d)]}）`;
const yr = d => Y(d) === Y(TODAY) ? '' : Y(d) + ' ';

let lunarFmt = null;
try { lunarFmt = new Intl.DateTimeFormat('zh-TW-u-ca-chinese', { timeZone: 'UTC', month: 'numeric', day: 'numeric' }); } catch { /* 不支援農曆就不顯示 */ }
const LM = ['', '正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const LD = n => n === 10 ? '初十' : n === 20 ? '二十' : n === 30 ? '三十' : '初十廿'[Math.floor(n / 10)] + ' 一二三四五六七八九'[n % 10];
function lunar(d) {
  if (!lunarFmt) return null;
  const p = lunarFmt.formatToParts(new Date(ms(d)));
  const raw = p.find(x => x.type === 'month')?.value || '';
  const day = parseInt(p.find(x => x.type === 'day')?.value, 10);
  let m = parseInt(raw.replace(/\D/g, ''), 10);
  if (!m) m = LM.indexOf(raw.replace(/[閏月]/g, '').replace('臘', '十二').replace('冬', '十一'));
  if (!day || m < 1) return null;
  return { m, day, text: (/閏|bis/.test(raw) ? '閏' : '') + LM[m] + '月' + LD(day) };
}

/* 農曆節日的國曆日期，用來推估隔年檔期 */
const FEST = {
  lny: { 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13', 2030: '2030-02-03', 2031: '2031-01-23', 2032: '2032-02-11' },
  dwu: { 2026: '2026-06-19', 2027: '2027-06-09', 2028: '2028-05-28', 2029: '2029-06-16', 2030: '2030-06-05', 2031: '2031-06-24', 2032: '2032-06-12' },
  zy: { 2026: '2026-08-27', 2027: '2027-08-16', 2028: '2028-09-03', 2029: '2029-08-24', 2030: '2030-08-13', 2031: '2031-09-01', 2032: '2032-08-20' }
};

/* ---------- 資料 ---------- */
let EV = [], CLUB = [], DIR = [], AUTO = {}, MAPV = {}, SPOTS = {}, NEWS = [];
const store = {
  get() { try { return JSON.parse(localStorage.getItem('tpe-fav') || '[]'); } catch { return []; } },
  set(v) { try { localStorage.setItem('tpe-fav', JSON.stringify(v)); return true; } catch { return false; } }
};
let favs = new Set(store.get());

function ruleDates(r, y) {
  if (r.t === 'md') return { s: `${y}-${r.s}`, e: `${r.e < r.s ? y + 1 : y}-${r.e}` };
  const base = FEST[r.t]?.[y];
  return base ? { s: add(base, r.a), e: add(base, r.b) } : null;
}

/* 決定現在該顯示哪一檔：先用官方日期，過了就推估下一檔 */
function resolve(ev) {
  const eds = [...(AUTO.matched?.[ev.id] || []), ...ev.editions];
  const live = eds.filter(x => x.e >= TODAY).sort((a, b) => a.s < b.s ? -1 : 1);
  if (live.length) return { ...live[0], est: false };
  if (ev.tbd && ev.tbd.e >= TODAY) return { s: ev.tbd.s, e: ev.tbd.e, est: true, tbd: ev.tbd.text };
  const last = eds.map(x => x.e).sort().pop() || '';
  if (ev.rule) for (let y = Y(TODAY) - 1; y <= Y(TODAY) + 2; y++) {
    const r = ruleDates(ev.rule, y);
    if (r && r.e >= TODAY && r.s > last) return { ...r, est: true, rolled: !!last };
  }
  return null;
}
function build(raw) {
  return raw.map(ev => {
    const w = resolve(ev);
    if (!w) return null;
    const o = { ...ev, w };
    if (w.rolled && ev.next) Object.assign(o, ev.next);
    /* 只在特定幾天舉行的活動，倒數到下一天 */
    const day = w.days?.find(d => d >= TODAY);
    o.start = day || w.s;
    o.on = day ? day === TODAY : w.s <= TODAY && w.e >= TODAY;
    if (w.tbd) o.on = false;
    o.left = diff(TODAY, w.e);
    o.till = diff(TODAY, o.start);
    return o;
  }).filter(Boolean).sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : a.w.e < b.w.e ? -1 : 1);
}
/* ---------- 流星雨：極大時刻、最適合拍的時段、相關報導 ---------- */
const hm = t => { const h = +t.slice(11, 13); return `${h < 5 ? '凌晨' : h < 8 ? '清晨' : h < 12 ? '上午' : h < 18 ? '下午' : '晚上'} ${h}:${t.slice(14, 16)}`; };
const dOf = t => t.slice(0, 10);
const md = d => `${M(d)}/${D(d)}`;
const peakText = w => `${yr(dOf(w.peak)).replace(' ', '/')}${mdw(dOf(w.peak))}${hm(w.peak)}`;
function bestText(w, full) {
  const [a, b] = w.best, day = dOf(a), end = `${dOf(b) > day ? '隔天 ' : ''}${+b.slice(11, 13)}:${b.slice(14, 16)}`;
  return `${full ? mdw(day) : md(day) + ' '}${hm(a)} 到 ${end}${full && +a.slice(11, 13) < 8 ? `，${md(add(day, -1))} 晚上就要出發` : ''}`;
}
const reportsOf = (m, w, next) => {
  const pk = dOf(w.peak), seen = new Set();
  return [...(AUTO.meteor?.news || []), ...NEWS].filter(n => (n.id === m.id || (!n.id && next)) && n.date >= add(pk, -75) && n.date <= add(pk, 5) && !seen.has(n.url) && seen.add(n.url))
    .sort((x, y) => x.date < y.date ? 1 : -1).slice(0, 8);
};
const skyOf = (m, w) => (AUTO.meteor?.sky || []).find(x => x.id === m.id && Math.abs(diff(x.date, dOf(w.peak))) <= 2);
/* 小型流星雨平常不列，有報導或天文館預報時才出現 */
function attachReports(list) {
  const first = list.find(e => e.meteor?.big);
  return list.filter(e => {
    if (!e.meteor) return true;
    e.rep = reportsOf(e.meteor, e.w, e === first); e.sky = skyOf(e.meteor, e.w);
    return e.meteor.big || e.rep.length || e.sky;
  });
}
const STAR = '<svg viewBox="0 0 360 190" preserveAspectRatio="xMaxYMin slice" aria-hidden="true"><g fill="#fff"><circle cx="352" cy="74" r="1.2"/><circle cx="296" cy="14" r="1"/><circle cx="236" cy="16" r="1.3"/><circle cx="353" cy="150" r="1"/><circle cx="346" cy="176" r="1.2"/><circle cx="205" cy="10" r=".8"/><circle cx="262" cy="50" r=".9"/><circle cx="350" cy="30" r="1.1"/></g><path d="M344 9L281 47" stroke="#ffd970" stroke-width="2" stroke-linecap="round"/><path d="M318 9L296 22" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity=".6"/></svg>';
function meteorCard() {
  const e = EV.find(x => x.meteor && x.till <= 45 && (x.rep.length || x.sky)); if (!e) return '';
  const n = e.rep.length + (e.sky ? 1 : 0);
  return `<a class="met" href="#e-${e.id}">${STAR}<h2>${esc(e.name)}</h2><dl><dt>極大</dt><dd>${peakText(e.w)}</dd><dt>最適合拍</dt><dd><b>${bestText(e.w)}</b></dd><dt>推薦地點</dt><dd>${e.meteor.spots.slice(0, 3).map(k => esc(SPOTS[k].short)).join('、')}</dd></dl><p>${n} 則相關報導，${e.on ? '就是今天' : count(e)}</p></a>`;
}
const VIS = { day: '那時台灣是白天，看不到那一刻，請拍下面的時段。', low: '那時輻射點還沒升起，請拍下面的時段。', ok: '那時台灣是晚上，可以拍到極大那一刻。' };
function meteorDetail(ev) {
  const w = ev.w, m = ev.meteor, find = `https://news.google.com/search?q=${encodeURIComponent(ev.name + ' ' + Y(dOf(w.peak)))}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`;
  return `<section class="sec d"><h2>什麼時候拍</h2><dl class="notes"><div><dt>極大時刻</dt><dd>約 ${peakText(w)}。${VIS[w.vis]}</dd></div><div><dt>最適合拍</dt><dd><b>${bestText(w, true)}</b></dd></div><div><dt>月光</dt><dd>${esc(w.mt)}</dd></div><div><dt>數量</dt><dd>理想天空下每小時約 ${m.zhr} 顆，實際會少很多</dd></div>${ev.sky?.say ? `<div><dt>天文館</dt><dd>${esc(ev.sky.say)}（<a href="${safe(ev.sky.url)}" target="_blank" rel="noopener" style="text-decoration:underline">看預報</a>）</dd></div>` : ''}</dl></section>
  <section class="sec d"><h2>推薦拍攝地點</h2><p>出發前一天看雲量，哪裡放晴就去哪裡</p><ul class="spots">${m.spots.map(k => SPOTS[k]).map(p => `<li><h3>${esc(p.name)}</h3><p>${esc(p.area)}</p><p>${esc(p.note)}</p><div class="links"><a class="more" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.q)}" target="_blank" rel="noopener">開地圖</a><a class="more" href="${safe(p.src)}" target="_blank" rel="noopener">看出處</a></div></li>`).join('')}</ul></section>
  <section class="sec d"><h2>相關報導</h2>${ev.rep.length ? `<ul class="news">${ev.rep.map(n => `<li><a href="${safe(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a><small>${esc(n.src)}，${yr(n.date)}${md(n.date)}</small></li>`).join('')}</ul>` : '<p>還沒有抓到這一場的新聞</p>'}<a class="more" href="${find}" target="_blank" rel="noopener">搜尋最新新聞</a></section>`;
}

const key = s => s.replace(/[\s「」『』【】\-－—~～・·．.()（）]/g, '').replace(/臺/g, '台');
function buildClubs(seed, auto) {
  const alive = c => (c.deadline || c.e || c.until || '9999') >= TODAY;
  const s = seed.filter(alive), urls = new Set(seed.map(c => c.url));
  const names = s.map(c => key(c.title).slice(0, 12));
  const a = auto.filter(c => alive(c) && !urls.has(c.url) && !names.some(n => key(c.title).includes(n)));
  return [...s, ...a].sort((x, y) => {
    const f = c => c.deadline || (c.s && c.s > TODAY ? c.s : c.e) || '9999';
    return f(x) < f(y) ? -1 : 1;
  });
}

/* ---------- 共用片段 ---------- */
const small = p => p.src.replace('/960px-', '/500px-').replace('width=960', 'width=500');
const pic = (p, big) => `<img src="${safe(big ? p.src : small(p))}" data-alt="${safe(p.src)}" alt="${esc(p.cap)}" loading="lazy" decoding="async" referrerpolicy="no-referrer-when-downgrade">`;
function dateBox(ev) {
  if (ev.w.tbd) return '<div class="date est"><span>日期</span><b>?</b><span>待公告</span></div>';
  if (ev.on && ev.w.e === TODAY) return '<div class="date on"><span>只剩</span><b>今</b><span>天</span></div>';
  if (ev.on) return `<div class="date on${ev.w.est ? ' est' : ''}"><span>還剩</span><b>${ev.left}</b><span>天</span></div>`;
  return dayBox(ev.start, ev.w.est);
}
const dayBox = (d, est, top) => `<div class="date${est ? ' est' : ''}"><span>${top || (est ? '約 ' : '') + M(d) + ' 月'}</span><b class="${wkCls(d)}">${D(d)}</b><span class="${wkCls(d)}">週${WK[wd(d)]}</span></div>`;
function range(w) {
  if (w.tbd) return w.tbd;
  if (w.days) return w.days.filter(d => d >= TODAY).map(d => yr(d) + mdw(d)).join('、');
  if (w.s === w.e) return yr(w.s) + mdw(w.s);
  return `${yr(w.s)}${M(w.s)}/${D(w.s)} 到 ${Y(w.e) !== Y(w.s) && !yr(w.s) ? Y(w.e) + ' ' : ''}${M(w.e)}/${D(w.e)}`;
}
/* 列表裡月份標題已經有年份，日期就不重複 */
const brief = w => w.tbd || (w.days ? w.days.filter(d => d >= TODAY).map(d => `${M(d)}/${D(d)}`).join('、') : w.s === w.e ? `${M(w.s)}/${D(w.s)}` : `${M(w.s)}/${D(w.s)} 到 ${M(w.e)}/${D(w.e)}`);
const count = ev => ev.w.tbd ? '日期待公告' : ev.on ? (ev.left ? `還有 ${ev.left} 天` : '今天最後一天') : ev.till === 1 ? '明天開始' : `${ev.till} 天後`;
const row = (ev, thumb = true) => `<a class="row c-${ev.cat}" href="#e-${ev.id}">${dateBox(ev)}<div><h3>${esc(ev.name)}</h3><p class="st">${ev.w.est && !ev.w.tbd ? '<em>推估</em>' : ''}${ev.meteor ? bestText(ev.w) : brief(ev.w)}</p><p>${esc(ev.city)}，<span class="ct">${CATS[ev.cat]}</span>${ev.on || ev.w.tbd ? '' : `，<span class="nb">${count(ev)}</span>`}</p></div>${thumb && ev.photos[0] ? pic(ev.photos[0]).replace('<img', '<img class="th"') : ''}</a>`;
const list = a => `<ul class="rows">${a.map(e => `<li>${row(e)}</li>`).join('')}</ul>`;

/* ---------- 活動 ---------- */
const flt = { cat: '', region: '' };
const pass = e => (!flt.cat || e.cat === flt.cat) && (!flt.region || e.region === flt.region || e.city === '全台' || e.region === '全');

function gantt(a, from, days, marks) {
  const to = add(from, days), pos = d => Math.max(0, Math.min(100, diff(from, d) / days * 100));
  return `<div class="gantt"><div class="gh" aria-hidden="true">${marks.map(m => `<span style="left:${pos(m)}%">${M(m)}月</span>`).join('')}</div>${a.map(e => {
    const L = pos(e.w.s), R = pos(add(e.w.e, 1));
    const bars = e.w.days ? e.w.days.filter(d => d >= from && d < to).map(d => `<i style="left:${pos(d)}%;width:1.2%"></i>`).join('') : `<i class="${e.w.est ? 'est' : ''}" style="left:${L}%;width:${Math.max(.8, R - L)}%"></i>`;
    return `<a class="g c-${e.cat}" href="#e-${e.id}"><span class="n"><span>${esc(e.name)}</span><span>${e.w.tbd ? '待公告' : e.w.days ? e.w.days.map(d => M(d) + '/' + D(d)).join('、') : `${M(e.w.s)}/${D(e.w.s)}–${M(e.w.e)}/${D(e.w.e)}`}</span></span><span class="trk" style="display:block">${bars}</span></a>`;
  }).join('')}</div><p class="key"><span><i></i>已公告</span><span><i class="est"></i>推估，等主辦單位公布</span></p>`;
}
function firsts(from, n) {
  const out = []; let y = Y(from), m = M(from);
  for (let i = 0; i < n; i++) { m++; if (m > 12) { m = 1; y++; } out.push(`${y}-${String(m).padStart(2, '0')}-01`); }
  return out;
}
function foot() {
  const bad = (AUTO.sources || []).filter(s => !s.ok);
  return `<footer class="foot"><p>${AUTO.generated ? `自動更新：${esc(AUTO.generated)}，每月 1 號和 15 號執行。` : '活動資料整理於 2026/12/16，之後每月 1 號和 15 號自動更新。'}${bad.length && AUTO.generated ? `這次沒抓到：${bad.map(s => esc(s.name)).join('、')}，沿用上次資料。` : ''}</p>
  <p>日期可能臨時異動，出發前請再看一次主辦單位公告。拍攝筆記是一般建議，現場以安全與規定為準。</p>
  <p>活動日期參考<a href="https://www.taiwan.net.tw/m1.aspx?sNo=0001019" target="_blank" rel="noopener">交通部觀光署活動年曆</a>與<a href="https://data.gov.tw/dataset/7778" target="_blank" rel="noopener">觀光資訊資料庫</a>（政府資料開放授權條款第 1 版）。流星雨參考<a href="https://www.imo.net/meteor-shower-calendar-2027/" target="_blank" rel="noopener">國際流星組織</a>與<a href="https://tam.gov.taipei/News.aspx?n=B64052C7930D4913&sms=2CF1F5E2E0B96411" target="_blank" rel="noopener">臺北市立天文館</a>，新聞由<a href="https://www.gdeltproject.org/" target="_blank" rel="noopener">GDELT Project</a>搜尋。照片來自維基共享資源，作者與授權標在每張照片下方。地圖底圖是<a href="https://maps.nlsc.gov.tw/" target="_blank" rel="noopener">內政部國土測繪中心</a>的臺灣通用電子地圖，活動位置參考 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 貢獻者與中文維基百科。</p></footer>`;
}
function home() {
  const on = EV.filter(e => e.on).sort((a, b) => a.left - b.left), soon = EV.filter(e => !e.on && !e.w.tbd && e.till <= 30);
  const l = lunar(TODAY), dl = CLUB.find(c => c.deadline);
  const f = EV.filter(pass), fon = f.filter(e => e.on).sort((a, b) => a.left - b.left);
  const next = f.filter(e => !e.on && !e.w.tbd), tbd = f.filter(e => e.w.tbd);
  const lead = fon.find(e => e.photos[0] && !e.w.est && e.left <= 45), rest = fon.filter(e => e !== lead);
  const strip = [...fon.filter(e => e.left <= 45), ...next.filter(e => e.till <= 90)].slice(0, 9);
  const groups = {};
  next.forEach(e => (groups[e.start.slice(0, 7)] ||= []).push(e));
  const ex = (AUTO.extra || []).filter(x => x.e >= TODAY);
  return `<header class="band"><h1>台灣拍照活動追蹤</h1><a class="mapb" href="#map" aria-label="在地圖上看附近正在進行的活動"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.5S4.5 15 4.5 9.7a7.5 7.5 0 0115 0C19.5 15 12 21.5 12 21.5z"/><circle cx="12" cy="9.7" r="2.7"/></svg></a><div class="today">
    <div class="page"><p class="ym">${Y(TODAY)} 年 ${M(TODAY)} 月</p><p class="d ${wkCls(TODAY)}">${D(TODAY)}</p><p class="wk ${wkCls(TODAY)}">星期${WK[wd(TODAY)]}${l ? '<br>' + l.text : ''}</p></div>
    <div><p class="sum">今天 ${on.length} 檔能拍<br>30 天內再開 ${soon.length} 檔</p><p>${dl ? `比賽 ${M(dl.deadline)}/${D(dl.deadline)} 截止：${esc(dl.title)}` : ''}</p></div></div></header>
  <div class="bar"><div class="chips" role="group" aria-label="篩選活動"><button class="chip" data-cat="" aria-pressed="${!flt.cat}">全部</button>${Object.entries(CATS).map(([k, v]) => `<button class="chip c-${k}" data-cat="${k}" aria-pressed="${flt.cat === k}">${v}</button>`).join('')}
    <select class="chip${flt.region ? ' on' : ''}" id="rg" aria-label="地區"><option value="">全部地區</option>${REGIONS.map(r => `<option value="${r}"${flt.region === r ? ' selected' : ''}>${r}${r.length === 1 ? '部' : ''}</option>`).join('')}</select></div></div>
  ${!f.length ? '<div class="empty"><h2>這個組合沒有活動</h2><p>換一個題材，或把地區改回全部。</p><button class="btn" data-reset>清除篩選</button></div>' : ''}
  ${(!flt.cat || flt.cat === 'sky') && !flt.region ? meteorCard() : ''}
  ${fon.length ? `<section class="sec"><h2>現在能拍</h2><p>最快結束的排前面</p>${lead ? `<a class="lead" href="#e-${lead.id}"><div class="ph">${pic(lead.photos[0], true)}</div></a>${row(lead, false)}` : ''}${list(rest)}</section>` : ''}
  ${strip.length ? `<section class="sec"><h2>未來 90 天檔期</h2>${gantt(strip, TODAY, 90, firsts(TODAY, 3).filter(d => diff(TODAY, d) < 88))}<a class="more" href="#year">看全年檔期</a></section>` : ''}
  ${Object.entries(groups).map(([k, a]) => `<section class="sec"><h2 class="mh">${+k.slice(5)} 月<small>${k.slice(0, 4)}</small></h2>${list(a)}</section>`).join('')}
  ${tbd.length ? `<section class="sec"><h2>日期還沒定</h2>${list(tbd)}</section>` : ''}
  ${ex.length && !flt.cat && !flt.region ? `<details class="ex"><summary>其他官方活動 ${ex.length} 檔</summary><ul class="rows">${ex.map(x => `<li><a href="${safe(x.url) || 'https://www.google.com/search?q=' + encodeURIComponent(x.name)}" target="_blank" rel="noopener" class="row">${dayBox(x.s > TODAY ? x.s : x.e, false, x.s > TODAY ? '' : '到 ' + M(x.e) + ' 月')}<div><h3>${esc(x.name)}</h3><p class="st">${range(x)}</p><p>${esc([x.city, x.by].filter(Boolean).join('，'))}</p></div></a></li>`).join('')}</ul></details>` : ''}
  ${foot()}`;
}

/* ---------- 月曆與全年檔期 ---------- */
let cur = TODAY.slice(0, 7), sel = TODAY, dayAll = false, dayAnim = false;
const cf = { cat: '', region: '' };
/* 月曆多兩類：學會活動，以及還分不出題材的官方活動 */
const CALCATS = { ...CATS, club: '學會', other: '其他' };
const AREA = { 北: /[台臺]北|新北|基隆|桃園|新竹/, 中: /苗栗|[台臺]中|彰化|南投|雲林/, 南: /嘉義|[台臺]南|高雄|屏東/, 東: /宜蘭|花蓮|[台臺]東/, 離島: /澎湖|金門|連江|馬祖/ };
const inArea = (t, g) => !g || AREA[g].test(t || '');
/* 自動抓來的官方活動沒有題材欄，從名稱判斷；看不出來就歸「其他」 */
const guessCat = n => /煙火/.test(n) ? 'firework' : /流星雨|星空|銀河/.test(n) ? 'sky' : /燈|[耶聖]誕|光影|光雕/.test(n) ? 'light' : /花季|花海|花祭|櫻|梅花|桐花|賞花/.test(n) ? 'flower' : /遶境|媽祖|廟|中元|王船|平安|祭典/.test(n) ? 'folk' : /賞鳥|賞鷹|賞蝶|螢|雲海|日出/.test(n) ? 'nature' : 'other';
const EXT = ' target="_blank" rel="noopener"';

/* 某一天的所有活動：key 是當天開始、只有幾天或指定日期的，其餘算進行中 */
function dayItems(d) {
  const on = x => x.days ? x.days.includes(d) : x.s <= d && x.e >= d;
  const main = x => x.s === d || !!x.days || diff(x.s, x.e) <= 3;
  const g = cf.region, out = [];
  EV.forEach(e => {
    if (e.w.tbd || !on(e.w) || (g && e.region !== g && e.city !== '全台' && e.region !== '全')) return;
    out.push({ cat: e.cat, key: main(e.w), end: e.w.e, name: e.name, est: e.w.est, sub: `${e.city}，${e.meteor ? bestText(e.w) : brief(e.w)}`, at: `href="#e-${e.id}"` });
  });
  (AUTO.extra || []).forEach(x => {
    if (!on(x) || !inArea(x.city, g)) return;
    out.push({ cat: guessCat(x.name), key: main(x), end: x.e, name: x.name, sub: [x.city, brief(x)].filter(Boolean).join('，'), at: `href="${safe(x.url) || 'https://www.google.com/search?q=' + encodeURIComponent(x.name)}"${EXT}` });
  });
  CLUB.forEach(c => {
    if (!(c.deadline ? c.deadline === d : c.s && on(c)) || !inArea(c.org, g)) return;
    out.push({ cat: 'club', key: true, dl: !!c.deadline, end: d, name: c.title, sub: `${c.org}，${c.deadline ? '比賽徵件這天截止' : KINDS[c.kind] || ''}`, at: `href="${safe(c.url)}"${EXT}` });
  });
  return out.filter(x => !cf.cat || x.cat === cf.cat).sort((x, y) => y.key - x.key || (x.end < y.end ? -1 : x.end > y.end ? 1 : 0));
}
function dayPanel(d) {
  const a = dayItems(d), can = a.filter(x => !x.dl).length, k = a.filter(x => x.key), rest = a.filter(x => !x.key), max = Math.max(3, 6 - k.length);
  const li = x => `<li><a class="ev c-${x.cat}" ${x.at}><i${x.dl ? ' class="dl"' : ''}></i><span><b>${esc(x.name)}</b><small><em>${CALCATS[x.cat]}</em>，${x.est ? '推估，' : ''}${esc(x.sub)}</small></span></a></li>`;
  const show = dayAll || rest.length <= max + 1 ? rest : rest.slice(0, max);
  return `<div class="dayp${dayAnim ? ' go' : ''}" id="dayp" style="--col:${wd(d)}"><div class="in"><h3>${mdw(d)}<small>${can ? `${can} 檔能拍` : a.length ? '只有比賽截止' : cf.cat || cf.region ? '這個篩選沒有活動' : '沒有收錄的活動'}</small></h3>
  ${k.length ? `<h4>當天開始或只有這幾天</h4><ul>${k.map(li).join('')}</ul>` : ''}${rest.length ? `${k.length ? '<h4>進行中</h4>' : ''}<ul>${show.map(li).join('')}</ul>` : ''}${show.length < rest.length ? `<button class="more" data-dall>還有 ${rest.length - show.length} 檔</button>` : ''}</div></div>`;
}
function cal(year) {
  const head = `<header class="band title"><h1>${year ? '全年檔期' : '月曆'}</h1></header><div class="seg" role="group" aria-label="切換檢視"><button data-go="cal" aria-pressed="${!year}">月曆</button><button data-go="year" aria-pressed="${!!year}">全年檔期</button></div>`;
  if (year) {
    const from = TODAY.slice(0, 8) + '01', a = EV.filter(e => e.w.s < add(from, 365));
    return `${head}<section class="sec">${gantt(a, from, 365, [from, ...firsts(from, 11)].filter((_, i) => i % 2 === 0))}</section>${foot()}`;
  }
  const f = cur + '-01', n = new Date(Date.UTC(Y(f), M(f), 0)).getUTCDate(), lead = wd(f), order = Object.keys(CALCATS);
  const cells = Array(lead).fill('<span></span>');
  for (let i = 0; i < n; i++) {
    const d = add(f, i), l = lunar(d), a = dayItems(d), by = {};
    a.forEach(x => { if (!x.dl) by[x.cat] = by[x.cat] || x.key; });
    const dots = order.filter(k => k in by).map(k => `<i class="c-${k}${by[k] ? ' k' : ''}"></i>`).join('') + (a.some(x => x.dl) ? '<i class="dl"></i>' : '');
    const say = order.filter(k => a.some(x => x.cat === k)).map(k => `${CALCATS[k]} ${a.filter(x => x.cat === k).length}`).join('、');
    cells.push(`<button class="day${d === TODAY ? ' td' : ''}" data-day="${d}" aria-expanded="${d === sel}" aria-label="${M(d)}月${D(d)}日，${say || '沒有活動'}"><b class="${wkCls(d)}">${i + 1}</b><small>${l ? (l.day === 1 ? LM[l.m] + '月' : LD(l.day)) : ''}</small><span class="dots">${dots}</span></button>`);
  }
  while (cells.length % 7) cells.push('<span></span>');
  if (sel.slice(0, 7) === cur) cells.splice((Math.floor((lead + D(sel) - 1) / 7) + 1) * 7, 0, dayPanel(sel));
  dayAnim = false;
  const nav = (dir, lab, p) => `<button data-mon="${dir}" aria-label="${lab}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="${p}"/></svg></button>`;
  const tbd = EV.filter(e => e.w.tbd && (!cf.cat || e.cat === cf.cat) && (!cf.region || e.region === cf.region));
  const used = new Set((AUTO.extra || []).map(x => guessCat(x.name)));
  return `${head}<div class="chips cc" role="group" aria-label="篩選月曆"><button class="chip" data-cc="" aria-pressed="${!cf.cat}">全部</button>${Object.entries(CALCATS).filter(([k]) => k !== 'other' || used.has(k)).map(([k, v]) => `<button class="chip c-${k}" data-cc="${k}" aria-pressed="${cf.cat === k}"><i></i>${v}</button>`).join('')}
    <select class="chip${cf.region ? ' on' : ''}" id="crg" aria-label="地區"><option value="">全部地區</option>${REGIONS.map(g => `<option value="${g}"${cf.region === g ? ' selected' : ''}>${g}${g.length === 1 ? '部' : ''}</option>`).join('')}</select></div>
  <div class="mon">${nav(-1, '上個月', 'M13 3l-7 7 7 7')}<h2>${Y(f)} 年 ${M(f)} 月</h2>${nav(1, '下個月', 'M7 3l7 7-7 7')}</div>
  <p class="key cal"><span><i class="big"></i>當天開始或只有這幾天</span><span><i class="sm"></i>進行中</span><span><i class="dl"></i>比賽截止</span></p>
  <div class="grid">${[...WK].map((w, i) => `<span class="w ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</span>`).join('')}${cells.join('')}</div>
  ${sel ? '' : '<p class="hint">點日期，看那天有什麼可以拍</p>'}
  ${tbd.length ? `<section class="sec"><h2>日期還沒定</h2><p>公布後會出現在月曆上</p>${list(tbd)}</section>` : ''}${foot()}`;
}
/* 展開後，點的那一天留在原位；內容被底部擋住時才往上捲 */
function pickDay(d) {
  const at = () => $(`[data-day="${d}"]`)?.getBoundingClientRect(), y0 = at()?.top;
  sel = sel === d ? '' : d; dayAll = false; dayAnim = !!sel; paint(true);
  const b = $(`[data-day="${d}"]`); b?.focus({ preventScroll: true });
  if (y0 !== undefined) scrollBy(0, at().top - y0);
  const inn = $('#dayp .in'); if (!inn) return;
  const r = at(), over = r.bottom + inn.scrollHeight + 16 - (innerHeight - $('#tabs').offsetHeight);
  if (over > 0) scrollBy({ top: Math.min(over, r.top - 12), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
}

/* ---------- 學會 ---------- */
let ck = '';
function clubRow(c) {
  const d = c.deadline || (c.s && (c.s > TODAY ? c.s : c.e));
  const box = d ? dayBox(d, false, c.deadline ? M(d) + ' 月截止' : '') : '<div class="date est"><span>日期</span><b>?</b><span>見公告</span></div>';
  const line = [c.deadline ? `${c.time ? esc(c.time) : '截止日 ' + mdw(c.deadline)}` : c.s ? range(c) + (c.time ? '，' + esc(c.time) : '') : '', esc(c.place || '')].filter(Boolean).join('<br>');
  return `<article class="club c-club">${box}<div><h3>${esc(c.title)}</h3><p>${esc(c.org)}，${KINDS[c.kind] || ''}</p>${line ? `<p>${line}</p>` : ''}${c.who || c.fee ? `<p>${esc([c.who, c.fee].filter(Boolean).join('；'))}</p>` : ''}${c.tip ? `<p>${esc(c.tip)}</p>` : ''}<div class="links">${safe(c.url) ? `<a class="more" href="${safe(c.url)}" target="_blank" rel="noopener">看公告</a>` : ''}${safe(c.site) ? `<a class="more" href="${safe(c.site)}" target="_blank" rel="noopener">報名網站</a>` : ''}</div></div></article>`;
}
function club() {
  const a = CLUB.filter(c => !ck || c.kind === ck), st = Object.fromEntries((AUTO.sources || []).map(s => [s.name, s]));
  return `<header class="band title"><h1>攝影學會活動</h1><p>外拍、比賽與講座，依日期或截止日排序</p></header>
  <div class="bar"><div class="chips" role="group" aria-label="篩選類型"><button class="chip" data-ck="" aria-pressed="${!ck}">全部</button>${Object.entries(KINDS).map(([k, v]) => `<button class="chip c-club" data-ck="${k}" aria-pressed="${ck === k}">${v}</button>`).join('')}</div></div>
  <section class="sec" style="padding-top:6px">${a.length ? a.map(clubRow).join('') : '<div class="empty" style="padding-left:0"><h2>目前沒有這類活動</h2><p>可以直接到下方的學會網站看看。</p></div>'}</section>
  <section class="sec"><h2>學會網站</h2><p>海外攝影團沒有收錄</p><ul class="dir" style="margin-top:8px">${DIR.map(d => {
    const s = st[d.name];
    return `<li><a href="${safe(d.url)}" target="_blank" rel="noopener">${esc(d.name)}</a><span>${d.auto ? '自動追蹤' : '只放連結'}</span><small>${d.note ? esc(d.note) : s?.at ? (s.ok ? `上次更新 ${esc(s.at)}` : `這次沒抓到，上次成功 ${esc(s.at)}`) : s && !s.ok ? '還沒成功抓取過，請先直接看網站' : '等待第一次自動更新'}</small></li>`;
  }).join('')}</ul></section>${foot()}`;
}

/* ---------- 收藏 ---------- */
function fav() {
  const a = EV.filter(e => favs.has(e.id));
  return `<header class="band title"><h1>收藏</h1><p>只存在這支手機的瀏覽器裡</p></header>${a.length ? `<section class="sec" style="padding-top:8px">${list(a)}</section>` : '<div class="empty"><h2>還沒有收藏</h2><p>打開任何一檔活動，按右上角的愛心，就會依日期排在這裡。</p><a class="btn" href="#home">去看活動</a></div>'}`;
}

/* ---------- 詳情 ---------- */
const NIGHT = new Set(['firefly', 'blue-tears', 'milkyway', 'lishan-light', 'cloudsea']);
function newMoons(w) {
  if (!lunarFmt) return [];
  const out = [];
  for (let d = w.s > TODAY ? w.s : TODAY; d <= w.e && out.length < 6; d = add(d, 1)) if (lunar(d)?.day === 1) out.push(d);
  return out;
}
function detail(ev) {
  const w = ev.w, p = ev.photos, q = encodeURIComponent(ev.q), nm = NIGHT.has(ev.id) ? newMoons(w) : [];
  const src = ev.meteor ? `<b>極大時刻</b>依<a href="${safe(w.url)}" target="_blank" rel="noopener">${esc(w.by)}</a>的預報換算成台灣時間，拍攝時段依輻射點高度和月光推算。` : w.est ? `<b>日期是推估的。</b>${esc(ev.basis)}${ev.src ? `（<a href="${safe(ev.src)}" target="_blank" rel="noopener">看依據</a>）` : ''}` : `<b>日期已公告。</b>資料來源：<a href="${safe(w.url)}" target="_blank" rel="noopener">${esc(w.by)}</a>`;
  const when = w.tbd ? '<div class="date est"><span>日期</span><b>?</b><span>待公告</span></div>' : w.days ? w.days.filter(d => d >= TODAY).map(d => dayBox(d)).join('') : w.s === w.e ? dayBox(w.s, w.est) : `${dayBox(w.s, w.est)}<span class="to">到</span>${dayBox(w.e, w.est)}`;
  const n = ev.notes;
  return `<div class="top"><button class="ib" data-back aria-label="返回"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8"/></svg>返回</button><span><button class="ib" data-share aria-label="分享"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 7.5L12 3.5l4 4M5 12v8h14v-8"/></svg></button><button class="ib" data-fav="${ev.id}" aria-pressed="${favs.has(ev.id)}" aria-label="收藏"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19.5S4 15 4 9.3A4.2 4.2 0 0112 7.5a4.2 4.2 0 018 1.8C20 15 12 19.5 12 19.5z"/></svg></button></span></div>
  ${p.length ? `<div class="gal${p.length > 1 ? ' many' : ''}" tabindex="0" role="region" aria-label="參考作品，可左右滑動">${p.map(x => `<figure><div class="im">${pic(x, true)}</div><figcaption>${esc(x.cap)}<small><a href="${safe(x.page)}" target="_blank" rel="noopener">${esc(x.by)}</a>${x.y ? '，' + x.y : ''}，${x.licUrl ? `<a href="${safe(x.licUrl)}" target="_blank" rel="noopener">${esc(x.lic)}</a>` : esc(x.lic)}</small></figcaption></figure>`).join('')}</div>` : ''}
  <div class="dt"><h1>${esc(ev.name)}</h1><p class="pl">${esc(ev.city)}，${esc(ev.place)}</p>
    <div class="when">${when}<p class="cnt">${count(ev)}</p></div>
    <p class="src">${src}${ev.time ? `<br>${esc(ev.time)}` : ''}</p></div>
  ${ev.meteor ? meteorDetail(ev) : ''}
  <section class="sec d"><h2>拍攝筆記</h2><dl class="notes"><div><dt>鏡頭</dt><dd>${esc(n.lens)}</dd></div><div><dt>設定</dt><dd>${esc(n.set)}</dd></div><div><dt>機位時間</dt><dd>${esc(n.spot)}</dd></div><div><dt>注意</dt><dd>${esc(n.safe)}</dd></div></dl></section>
  ${nm.length ? `<section class="sec d"><h2>月光最弱的日子</h2><p>農曆初一前後幾天最適合</p><ul class="moon">${nm.map(d => `<li>${yr(d)}${mdw(d)}</li>`).join('')}</ul></section>` : ''}
  <section class="sec d"><h2>更多往年作品</h2><p>${p.length ? '到各平台看其他攝影者的拍法' : '還沒找到可直接放上來的授權照片，先到各平台看'}</p><div class="works"><a href="https://www.flickr.com/search/?text=${q}" target="_blank" rel="noopener">Flickr</a><a href="https://www.instagram.com/explore/tags/${encodeURIComponent(ev.q.split(' ')[0])}/" target="_blank" rel="noopener">Instagram</a><a href="https://500px.com/search?q=${q}&type=photos" target="_blank" rel="noopener">500px</a><a href="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(ev.q + ' 攝影')}" target="_blank" rel="noopener">Google 圖片</a></div></section>
  ${ev.past.length ? `<section class="sec d"><h2>往年日期</h2><dl class="notes">${ev.past.map(([s, e]) => `<div><dt>${Y(s)}</dt><dd>${M(s)}/${D(s)}${e !== s ? ` 到 ${M(e)}/${D(e)}` : ''}</dd></div>`).join('')}</dl></section>` : ''}
  <div class="act"><a class="btn s" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((ev.city === '全台' ? '' : ev.city.split('、')[0] + ' ') + ev.place.split(/[、；]/)[0])}" target="_blank" rel="noopener">開地圖</a>${w.tbd ? `<a class="btn" href="${safe(ev.src)}" target="_blank" rel="noopener">看官方頁面</a>` : '<button class="btn" data-ics>加入行事曆</button>'}</div>`;
}
function toCal(ev) {
  const z = t => new Date(Date.parse(t + ':00+08:00')).toISOString().replace(/[-:]|\.\d+/g, '');
  const w = ev.w, m = ev.meteor, s = m ? z(w.best[0]) : (w.days ? ev.start : w.s).replace(/-/g, ''), e = m ? z(w.best[1]) : add(w.days ? ev.start : w.e, 1).replace(/-/g, '');
  const t = (w.est ? '（日期推估）' : '') + ev.name, loc = ev.city + ' ' + ev.place, note = `${m ? `極大時刻：${peakText(w)}\n月光：${w.mt}\n` : ''}鏡頭：${ev.notes.lens}\n設定：${ev.notes.set}\n機位時間：${ev.notes.spot}\n注意：${ev.notes.safe}\n${location.href}`;
  if (/Android/i.test(navigator.userAgent)) {
    window.open(`https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(t)}&dates=${s}/${e}&location=${encodeURIComponent(loc)}&details=${encodeURIComponent(note)}`, '_blank', 'noopener');
    return;
  }
  const x = v => v.replace(/[\;,]/g, c => '\\' + c).replace(/\n/g, '\\n');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//taiwan-photo-events//ZH', 'BEGIN:VEVENT', `UID:${ev.id}-${s}@taiwan-photo-events`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`, `DTSTART${m ? '' : ';VALUE=DATE'}:${s}`, `DTEND${m ? '' : ';VALUE=DATE'}:${e}`, `SUMMARY:${x(t)}`, `LOCATION:${x(loc)}`, `DESCRIPTION:${x(note)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  a.download = ev.id + '.ics'; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
}

/* ---------- 畫面切換 ---------- */
let tab = '', open = null, back = null, scrolls = {};
const VIEWS = { home, cal: () => cal(false), year: () => cal(true), club, fav, map: () => mapView() };
function paint(keep) {
  const y = keep ? scrollY : scrolls[tab] || 0, cx = $('.chips')?.scrollLeft || 0;
  if (tab !== 'map') mapLeave();
  $('#view').innerHTML = VIEWS[tab]();
  document.body.classList.toggle('onmap', tab === 'map');
  if (tab === 'map') mapEnter();
  if (keep && $('.chips')) $('.chips').scrollLeft = cx;
  document.querySelectorAll('#tabs a').forEach(a => (a.dataset.t === (tab === 'year' ? 'cal' : tab)) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  scrollTo(0, y);
}
function route() {
  const h = decodeURIComponent(location.hash.slice(1)), sh = $('#sheet');
  if (h.startsWith('e-') && MAPV[h.slice(2)]) {
    if (!tab) { tab = 'home'; paint(); }
    if (!open) back = document.activeElement;
    open = MAPV[h.slice(2)];
    sh.innerHTML = detail(open); sh.className = 'c-' + open.cat; sh.hidden = false; sh.scrollTop = 0;
    document.body.classList.add('open'); document.title = open.name + '｜台灣拍照活動追蹤';
    sh.focus({ preventScroll: true });
    return;
  }
  const was = open; open = null; sh.hidden = true; sh.innerHTML = ''; document.body.classList.remove('open'); document.title = '台灣拍照活動追蹤';
  const t = VIEWS[h] ? h : 'home';
  if (t !== tab) { if (tab) scrolls[tab] = was ? scrolls[tab] : scrollY; tab = t; paint(); }
  else if (was) { if (tab === 'fav') paint(true); back?.focus?.({ preventScroll: true }); }
}
let tm;
function toast(s) { const t = $('#toast'); t.textContent = s; t.classList.add('on'); clearTimeout(tm); tm = setTimeout(() => t.classList.remove('on'), 2200); }

document.addEventListener('click', async e => {
  const b = e.target.closest('button,[data-reset]'); if (!b) return;
  const d = b.dataset;
  if ('reload' in d) location.reload();
  else if ('cat' in d) { flt.cat = d.cat; paint(true); }
  else if ('reset' in d) { flt.cat = flt.region = ''; paint(true); }
  else if ('ck' in d) { ck = d.ck; paint(true); }
  else if ('go' in d) location.replace('#' + d.go);
  else if ('mon' in d) { const t = new Date(Date.UTC(+cur.slice(0, 4), +cur.slice(5) - 1 + +d.mon, 1)); cur = iso(t).slice(0, 7); sel = cur === TODAY.slice(0, 7) ? TODAY : ''; dayAll = false; paint(true); }
  else if ('day' in d) pickDay(d.day);
  else if ('dall' in d) { dayAll = true; paint(true); }
  else if ('cc' in d) { cf.cat = d.cc; dayAll = false; paint(true); }
  else if ('back' in d) { if (history.state?.in) history.back(); else location.replace('#' + (tab || 'home')); }
  else if ('fav' in d) {
    favs.has(d.fav) ? favs.delete(d.fav) : favs.add(d.fav);
    const on = favs.has(d.fav); b.setAttribute('aria-pressed', on);
    toast(store.set([...favs]) ? (on ? '已加入收藏' : '已取消收藏') : '瀏覽器不允許儲存，關閉後收藏會消失');
  }
  else if ('ics' in d) toCal(open);
  else if ('share' in d) {
    const s = { title: open.name, text: `${open.name} ${range(open.w)}${open.w.est ? '（推估）' : ''}`, url: location.href };
    try { if (navigator.share) await navigator.share(s); else { await navigator.clipboard.writeText(s.text + ' ' + s.url); toast('已複製連結'); } } catch (err) { if (err.name !== 'AbortError') toast('沒辦法分享，請直接複製網址'); }
  }
});
document.addEventListener('change', e => { if (e.target.id === 'rg') { flt.region = e.target.value; paint(true); } else if (e.target.id === 'crg') { cf.region = e.target.value; dayAll = false; paint(true); } });
/* 縮圖失敗時改用原圖網址，再失敗就收起來 */
document.addEventListener('error', e => {
  const i = e.target; if (i.tagName !== 'IMG') return;
  if (i.dataset.alt && i.src !== i.dataset.alt) { i.src = i.dataset.alt; i.dataset.alt = ''; }
  else if (i.classList.contains('th')) i.remove();
  else i.closest('.lead')?.remove();
}, true);
addEventListener('hashchange', () => { if (location.hash.startsWith('#e-')) { if (!history.state) history.replaceState({ in: 1 }, ''); } route(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) $('[data-back]')?.click(); });

const load = (u, d) => fetch(u, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }).catch(err => { if (d === undefined) throw err; return d; });
function loadAll(tag = '') {
  return Promise.all([load('data/events.json' + tag), load('data/auto.json' + tag, {}), load('data/clubs.json' + tag, { items: [], directory: [] })]).then(([ev, au, cl]) => {
    AUTO = au; SPOTS = ev.spots || {}; NEWS = ev.news || [];
    EV = attachReports(build(ev.events)); MAPV = Object.fromEntries(EV.map(e => [e.id, e]));
    CLUB = buildClubs(cl.items, au.clubs || []); DIR = cl.directory;
  });
}
loadAll().then(route).catch(() => { $('#view').innerHTML = '<header class="band"><h1>台灣拍照活動追蹤</h1></header><div class="empty"><h2>活動資料沒有載入</h2><p>檢查網路後再試一次。</p><button class="btn" data-reload>重新載入</button></div>'; });

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
