'use strict';
/* 主題：系統、淺色、深色。放在樣式之前執行，開頁時才不會先閃一下別的顏色 */
const THEMES = { '': '系統', light: '淺色', dark: '深色' };
function getTheme() { return document.documentElement.dataset.theme || ''; }
function setTheme(t) {
  const el = document.documentElement;
  if (t === 'light' || t === 'dark') el.dataset.theme = t; else delete el.dataset.theme;
  try { t ? localStorage.setItem('tpe-theme', t) : localStorage.removeItem('tpe-theme'); return true; } catch { return false; }
}
try { const t = localStorage.getItem('tpe-theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch { /* 不能讀就跟隨系統 */ }
