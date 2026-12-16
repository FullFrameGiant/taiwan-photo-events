'use strict';
/* 「設定」視窗：更新資料與主題。更新時用使用者自己的 GitHub 金鑰觸發 Actions。
   金鑰只存在這支手機的瀏覽器（localStorage），只會送到 api.github.com，不會寫進網頁或 repo。 */

const REPO = 'FullFrameGiant/taiwan-photo-events', FLOW = 'update.yml';
const GH = `https://api.github.com/repos/${REPO}/actions`;
const FLOW_PAGE = `https://github.com/${REPO}/actions/workflows/${FLOW}`;
const NEW_KEY = 'https://github.com/settings/personal-access-tokens/new?name=taiwan-photo-events&description=' + encodeURIComponent('拍照活動網頁的更新按鈕') + '&target_name=FullFrameGiant&expires_in=365&actions=write';
const STEPS = ['送出更新要求', '抓取活動與新聞', '發佈網頁', '載入新資料'];
const keyBox = {
  get() { try { return localStorage.getItem('tpe-gh') || ''; } catch { return ''; } },
  set(v) { try { v ? localStorage.setItem('tpe-gh', v) : localStorage.removeItem('tpe-gh'); return true; } catch { return false; } }
};
const dlg = $('#upd'), nap = t => new Promise(r => setTimeout(r, t));
let job = null, memKey = '';
const ghKey = () => keyBox.get() || memKey;

function ago() {
  const t = Date.parse((AUTO.generated || '').replace(' ', 'T') + ':00+08:00');
  return t ? Math.max(0, Math.round((Date.now() - t) / 6e4)) : Infinity;
}
const agoText = m => m === Infinity ? '' : m < 1 ? '剛剛' : m < 60 ? `${m} 分鐘前` : m < 1440 ? `${Math.floor(m / 60)} 小時前` : `${Math.floor(m / 1440)} 天前`;

const busy = () => !!job && !job.err && job.step < STEPS.length;
let askKey = false; /* 按了「更新資料」但還沒有金鑰 */

const KEY_FORM = `<h3>第一次更新要先設定金鑰</h3>
  <p>更新會啟動你的 GitHub Actions，所以需要一把只有你有的金鑰。設定一次，之後一按就更新。</p>
  <ol class="how"><li><a href="${NEW_KEY}" target="_blank" rel="noopener">打開 GitHub 建立金鑰頁</a>，名稱和權限已經填好</li><li>Repository access 選 Only select repositories，再選 taiwan-photo-events</li><li>確認 Permissions 裡有 Actions：Read and write</li><li>按 Generate token，複製後貼到下面</li></ol>
  <form id="keyf"><input type="text" name="username" value="taiwan-photo-events" autocomplete="username" hidden><label>GitHub 金鑰<input type="password" name="token" autocomplete="current-password" autocapitalize="off" spellcheck="false" placeholder="github_pat_ 開頭" required></label><p class="mut" id="keymsg">只存在這支手機的瀏覽器，不會放上網頁。</p><button class="btn y c-light">儲存並更新</button></form>
  <p class="mut" style="margin-top:12px">不想設定的話，也可以<a href="${FLOW_PAGE}" target="_blank" rel="noopener">到 GitHub 按 Run workflow</a>。</p>`;

function updView() {
  const run = busy(), src = AUTO.sources || [], bad = src.filter(s => !s.ok).length;
  const head = `<div class="hd"><h2 id="updh">設定</h2><button class="ib" data-updx aria-label="關閉"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;
  const when = `<p class="mut">${AUTO.generated ? `目前資料：${esc(AUTO.generated)}（${agoText(ago())}）` : '還沒有更新過'}</p>`;
  const btn = `<button class="btn y c-light" data-updgo>更新資料</button>${when}`;
  const prog = `<ol class="prog" aria-live="polite">${STEPS.map((t, i) => `<li class="${i < job?.step ? 'ok' : i === job?.step ? 'now' : ''}">${t}</li>`).join('')}</ol>`;
  const main = run ? `<h3>正在更新</h3>${prog}<p class="mut">通常要 2 到 6 分鐘，可以先關掉這個視窗繼續看活動。</p>`
    : job?.err ? `<h3>沒有更新成功</h3><p>${job.err}</p>${btn}`
    : askKey ? KEY_FORM
    : job ? `<h3>更新完成</h3>${prog}${btn}` : btn;
  const theme = `<h3 id="thh">主題</h3><div class="seg" role="group" aria-labelledby="thh">${Object.entries(THEMES).map(([k, v]) => `<button data-theme-set="${k}" aria-pressed="${getTheme() === k}">${v}</button>`).join('')}</div>`;
  const list = src.length ? `<details${job && !run ? ' open' : ''}><summary>資料來源${bad ? `，${bad} 個沒抓到` : '，全部正常'}</summary><ul class="srcs">${src.map(s => `<li><i class="${s.ok ? '' : 'bad'}"></i><span>${esc(s.name)}</span><small>${s.ok ? `正常，${+s.n || 0} 筆` : '沒抓到，用舊資料'}</small></li>`).join('')}</ul><p class="mut" style="margin-top:8px">學會網站 6 小時內只會去抓一次，避免被對方擋下。</p>${ghKey() && !run ? '<button class="more" data-updforget>移除這支手機上的 GitHub 金鑰</button>' : ''}</details>` : '';
  return head + main + theme + list;
}
function drawUpd() {
  $('#tabs [data-upd]').classList.toggle('spin', busy());
  if (dlg.open && !dlg.querySelector('input:focus')) dlg.innerHTML = updView();
}
function openUpd() {
  if (dlg.open) return;
  if (!busy()) job = null;
  askKey = false; dlg.showModal(); dlg.innerHTML = updView(); dlg.scrollTop = 0;
}

async function gh(path, opt = {}) {
  const r = await fetch(GH + path, { ...opt, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + ghKey() } });
  if (!r.ok) throw Object.assign(new Error('GitHub ' + r.status), { status: r.status });
  return r.status === 204 ? null : r.json().catch(() => null);
}
const WHY = {
  401: '金鑰無效或已過期。請移除舊的，再建立一把新的。',
  403: '金鑰的權限不夠。請確認 Actions 設成 Read and write。',
  404: '金鑰看不到這個 repo。建立時 Repository access 要選 taiwan-photo-events。',
  422: 'GitHub 不接受這次要求，請到 Actions 頁面看看 workflow 是不是被停用了。'
};
const fail = (why, url) => { job = { step: 0, err: why + (url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">看執行紀錄</a>` : '') }; drawUpd(); if (!dlg.open) toast('更新沒有成功，再按一次「更新資料」'); };

async function startUpd() {
  if (busy()) return;
  if (!ghKey()) { job = null; askKey = true; return drawUpd(); }
  askKey = false;
  const before = AUTO.generated, runs = () => gh(`/workflows/${FLOW}/runs?event=workflow_dispatch&per_page=5`).then(x => x.workflow_runs), end = Date.now() + 20 * 6e4;
  job = { step: 0 }; drawUpd();
  let last = 0; /* 用編號認這次執行，不靠手機時鐘 */
  try { last = (await runs())[0]?.id || 0; await gh(`/workflows/${FLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) }); }
  catch (e) { return fail(WHY[e.status] || '連不上 GitHub，檢查網路後再試一次。'); }
  job.step = 1; drawUpd();
  let run = null, miss = 0;
  while (Date.now() < end) {
    await nap(6000);
    try {
      if (!run) run = (await runs()).find(x => x.id > last) || null;
      else {
        run = await gh('/runs/' + run.id);
        const d = (await gh(`/runs/${run.id}/jobs`)).jobs.find(x => x.name === 'deploy'), step = d && d.status !== 'queued' ? 2 : 1;
        if (step !== job.step) { job.step = step; drawUpd(); }
        if (run.status === 'completed') break;
      }
      miss = 0;
    } catch { if (++miss > 8) return fail('連線中斷，不過更新可能還在 GitHub 上進行，過幾分鐘再打開網頁看看。', run?.html_url); }
  }
  if (run?.status !== 'completed') return fail('等了 20 分鐘還沒完成。', run?.html_url || FLOW_PAGE);
  if (run.conclusion !== 'success') return fail('GitHub 那邊執行失敗。', run.html_url);
  job.step = 3; drawUpd();
  for (let i = 0; i < 15; i++) {
    try { await loadAll('?t=' + Date.now()); if (AUTO.generated !== before) break; } catch { /* 再試 */ }
    await nap(6000);
  }
  if (AUTO.generated === before) return fail('GitHub 已經更新完成，但網頁還在顯示舊資料，過幾分鐘重新整理就會換新。');
  job.step = 4; if (tab) paint(true); drawUpd(); toast('更新完成');
}

document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) { if (e.target === dlg && e.clientY < dlg.getBoundingClientRect().top) dlg.close(); return; } /* 點視窗外面就關閉 */
  const d = b.dataset;
  if ('upd' in d) openUpd();
  else if ('themeSet' in d) {
    const ok = setTheme(d.themeSet);
    dlg.querySelectorAll('[data-theme-set]').forEach(x => x.setAttribute('aria-pressed', x === b));
    if (!ok) toast('瀏覽器不允許儲存，下次打開會恢復成系統主題');
  }
  else if ('updx' in d) dlg.close();
  else if ('updgo' in d) startUpd();
  else if ('updforget' in d) { keyBox.set(''); memKey = ''; job = null; drawUpd(); toast('已移除金鑰'); }
});
dlg.addEventListener('submit', e => {
  e.preventDefault();
  const v = e.target.token.value.trim(), msg = $('#keymsg');
  if (/^gh[a-z]_/.test(v)) { msg.textContent = '這是權限較大的舊式金鑰，不適合放在網頁裡。請用上面的連結建立 github_pat_ 開頭的金鑰。'; return; }
  if (!/^github_pat_\w{20,}$/.test(v)) { msg.textContent = '格式不對，金鑰是 github_pat_ 開頭的一長串文字，請重新複製。'; return; }
  memKey = v; if (!keyBox.set(v)) toast('瀏覽器不允許儲存，這次可以用，下次要再貼一次');
  document.activeElement?.blur(); job = null; startUpd();
});
