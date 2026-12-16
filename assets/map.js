'use strict';
/* 附近能拍：以手機位置為圓心，標出 20 公里內今天正在進行的活動。
   底圖是內政部國土測繪中心的臺灣通用電子地圖，導航開 Google 地圖。位置只在手機上計算，不會存起來，也不會上傳。 */

const KM = 20;
const TILE = 'https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}';
let map = null, pins = [], here = null, ring = null, picked = null, geoErr = '', asking = false;

/* 今天正在進行、而且有座標的活動；一個活動有好幾個地點時，每個地點一個標記 */
function nowPoints() {
  const out = [], put = (o, pts) => (pts || []).forEach(([place, lat, lng], i) => out.push({ ...o, place, lat, lng, key: o.id + '-' + i }));
  EV.filter(e => e.on).forEach(e => put({ id: e.id, name: e.name, cat: e.cat, when: e.meteor ? bestText(e.w) : range(e.w), est: e.w.est, time: e.time, href: '#e-' + e.id }, e.pts));
  (AUTO.extra || []).forEach((x, i) => {
    if (x.s > TODAY || x.e < TODAY || (x.days && !x.days.includes(TODAY)) || !x.pt) return;
    put({ id: 'x' + i, name: x.name, cat: guessCat(x.name), when: range(x), href: safe(x.url) || 'https://www.google.com/search?q=' + encodeURIComponent(x.name), ext: true }, [[x.city || '', ...x.pt]]);
  });
  CLUB.forEach((c, i) => {
    if (c.deadline || !c.pt || !(c.s <= TODAY && c.e >= TODAY)) return;
    put({ id: 'c' + i, name: c.title, cat: 'club', when: range(c), time: c.time, href: safe(c.url), ext: true }, [[c.place || '', ...c.pt]]);
  });
  return out;
}
/* 正在進行但查不到位置的活動，列出名稱，不假裝它們不存在 */
const noPoint = () => [...EV.filter(e => e.on && !e.pts?.length).map(e => e.name), ...(AUTO.extra || []).filter(x => x.s <= TODAY && x.e >= TODAY && (!x.days || x.days.includes(TODAY)) && !x.pt).map(x => x.name)];
function km(a, b) {
  const r = x => x * Math.PI / 180, h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const far = d => d < 1 ? `${Math.max(50, Math.round(d * 20) * 50)} 公尺` : d < 10 ? `${d.toFixed(1)} 公里` : `${Math.round(d)} 公里`;

function mapView() {
  return `<header class="band title mapt"><a class="ib" href="#home" aria-label="回活動"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5l-7 7 7 7"/></svg></a><h1>附近能拍</h1><button class="ib" data-here aria-label="重新定位"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg></button></header>
  <div id="map" role="application" aria-label="附近活動地圖"></div><div id="near" aria-live="polite"></div>`;
}

function need(tag, attr, url) {
  return new Promise((ok, no) => {
    const old = document.querySelector(`${tag}[${attr}="${url}"]`);
    if (old?.dataset.ok) return ok();
    const el = old || Object.assign(document.createElement(tag), tag === 'link' ? { rel: 'stylesheet' } : {});
    el.addEventListener('load', () => { el.dataset.ok = 1; ok(); }); el.addEventListener('error', () => { el.remove(); no(new Error(url)); });
    if (!old) { el.setAttribute(attr, url); document.head.append(el); }
  });
}
async function mapEnter() {
  mapLeave(); near();
  try { await Promise.all([need('link', 'href', 'assets/leaflet/leaflet.css'), need('script', 'src', 'assets/leaflet/leaflet.js')]); }
  catch { if (tab === 'map') $('#near').innerHTML = '<div class="nh"><h2>地圖沒有載入</h2><p>檢查網路後再試一次。</p><button class="btn" data-reload>重新載入</button></div>'; return; }
  if (tab !== 'map' || map || !$('#map')) return;
  map = L.map('map', { zoomControl: false, attributionControl: false, minZoom: 6, maxZoom: 18 }).fitBounds([[21.9, 119.9], [25.3, 122]]);
  L.control.attribution({ prefix: false }).addTo(map).addAttribution('底圖 © <a href="https://maps.nlsc.gov.tw/" target="_blank" rel="noopener">內政部國土測繪中心</a>，地點 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>');
  L.control.zoom({ position: 'topright', zoomInTitle: '放大', zoomOutTitle: '縮小' }).addTo(map);
  L.tileLayer(TILE, { maxZoom: 18, bounds: [[20.5, 116.5], [27, 124]] }).addTo(map);
  map.on('click', e => { if (geoErr) setHere({ lat: e.latlng.lat, lng: e.latlng.lng, manual: true }); else if (picked) pick(null); });
  if (here) setHere(here, true); else { drawPins(); locate(); }
}
function mapLeave() { if (map) { map.remove(); map = null; } pins = []; ring = null; picked = null; }

function locate() {
  if (asking) return;
  if (!navigator.geolocation) { geoErr = '這個瀏覽器不支援定位。'; return near(); }
  asking = true; geoErr = ''; near();
  navigator.geolocation.getCurrentPosition(p => {
    asking = false; setHere({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy });
  }, e => {
    asking = false; here = null; ring?.remove(); ring = null; drawPins();
    geoErr = e.code === 1 ? '瀏覽器沒有使用位置的權限。請檢查兩個地方：手機設定裡這個瀏覽器的位置權限，以及瀏覽器裡這個網站的權限。' : e.code === 3 ? '定位花太久了，移到收訊好一點的地方再試。' : '現在找不到你的位置，確認定位已開啟再試。';
    near();
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}
function setHere(p) {
  here = p; picked = null; if (!p.manual) geoErr = '';
  if (!map) return;
  ring?.remove();
  const red = getComputedStyle(document.body).getPropertyValue('--cover').trim() || '#b8141c';
  ring = L.layerGroup([
    L.circle([p.lat, p.lng], { radius: KM * 1000, color: red, weight: 2, dashArray: '6 6', fillColor: red, fillOpacity: .05, interactive: false }),
    ...(p.acc > 60 && p.acc < 5000 ? [L.circle([p.lat, p.lng], { radius: p.acc, stroke: false, fillColor: '#2c6bed', fillOpacity: .15, interactive: false })] : []),
    L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'me', html: '<i></i>', iconSize: [22, 22] }), interactive: false, zIndexOffset: 900 })
  ]).addTo(map);
  drawPins(); near(); fitRing();
}
function fitRing() {
  map.invalidateSize();
  map.fitBounds(L.latLng(here.lat, here.lng).toBounds(KM * 2000), { padding: [6, 6] });
}

const PIN = '<svg viewBox="0 0 32 42" aria-hidden="true"><path d="M16 41S2.5 26.5 2.5 15.6a13.5 13.5 0 0127 0C29.5 26.5 16 41 16 41z"/><circle cx="16" cy="15.5" r="5.2"/></svg>';
let POINTS = [];
function drawPins() {
  pins.forEach(p => p.remove()); pins = [];
  POINTS = nowPoints().map(p => ({ ...p, d: here ? km(here, p) : null })).sort((a, b) => a.d - b.d);
  POINTS.forEach(p => {
    const out = here && p.d > KM, on = picked === p.key;
    const m = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: `pin c-${p.cat}${out ? ' out' : ''}${on ? ' on' : ''}`, html: PIN, iconSize: [44, 44], iconAnchor: [22, 43] }), title: p.name, alt: `${p.name}，${p.place}`, zIndexOffset: on ? 1000 : out ? -500 : 0, riseOnHover: true });
    m.on('click', () => pick(p.key)); m.addTo(map); pins.push(m);
  });
}
function pick(k) {
  picked = k; drawPins(); near();
  const p = POINTS.find(x => x.key === k); map.invalidateSize();
  if (!p) return here && fitRing();
  if (map.getBounds().pad(-.12).contains([p.lat, p.lng])) return;
  here && p.d > KM ? map.fitBounds([[here.lat, here.lng], [p.lat, p.lng]], { padding: [50, 50] }) : map.panTo([p.lat, p.lng]);
}

const nearRow = p => `<li><button class="ev c-${p.cat}" data-pin="${esc(p.key)}"><i></i><span><b>${esc(p.name)}</b><small>${esc(p.place)}${p.d === null ? '' : `，<em>${far(p.d)}</em>`}</small></span></button></li>`;
function near() {
  const box = $('#near'); if (!box) return;
  const p = picked && POINTS.find(x => x.key === picked);
  if (p) {
    box.innerHTML = `<div class="nh c-${p.cat}"><div class="hd"><h2>${esc(p.name)}</h2><button class="ib" data-pin="" aria-label="回清單"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <p><span class="ct">${CALCATS[p.cat]}</span>，${p.est ? '推估，' : ''}${esc(p.when)}</p>${p.time ? `<p>${esc(p.time)}</p>` : ''}<p>${esc(p.place)}${p.d === null ? '' : `，離${here.manual ? '圓心' : '你'}直線 ${far(p.d)}`}</p>
    <div class="nb"><a class="btn go" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=driving" target="_blank" rel="noopener">用 Google 地圖導航</a><a class="btn s" href="${esc(p.href)}"${p.ext ? ' target="_blank" rel="noopener"' : ''}>${p.ext ? '看活動資訊' : '看拍攝筆記'}</a></div></div>`;
    return;
  }
  if (!here) {
    box.innerHTML = geoErr ? `<div class="nh"><h2>沒有取得你的位置</h2><p>${geoErr}也可以直接點地圖，用那一點當圓心。</p><button class="btn" data-here>再試一次</button></div>` : '<div class="nh"><h2>正在取得你的位置</h2><p>手機詢問時請按「允許」。位置只用來算距離，不會存起來。</p></div>';
    return;
  }
  const lost = noPoint(), a = POINTS.filter(x => x.d <= KM), seen = new Set(a.map(x => x.id));
  /* 遠處的活動只列最近的那個地點 */
  const b = POINTS.filter(x => x.d > KM && !seen.has(x.id) && seen.add(x.id)).slice(0, Math.max(3, 5 - a.length));
  box.innerHTML = `<div class="nh"><h2>${a.length ? `${KM} 公里內有 ${new Set(a.map(x => x.id)).size} 檔正在進行` : `${KM} 公里內目前沒有進行中的活動`}</h2></div>
  ${a.length ? `<ul>${a.map(nearRow).join('')}</ul>` : ''}${b.length ? `<h3>${a.length ? '再遠一點' : '離你最近的'}</h3><ul>${b.map(nearRow).join('')}</ul>` : ''}${lost.length ? `<p class="lost">另外 ${lost.length} 檔也在進行，但還沒有位置資料：${lost.map(esc).join('、')}。<a href="#home">到活動頁看</a></p>` : ''}`;
  box.scrollTop = 0;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-here],[data-pin]'); if (!b || !map) return;
  if ('here' in b.dataset) locate(); else pick(b.dataset.pin || null);
});
addEventListener('resize', () => map?.invalidateSize());
