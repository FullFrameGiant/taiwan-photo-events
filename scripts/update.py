#!/usr/bin/env python3
"""抓取官方活動日期與攝影學會公告，寫入 data/auto.json。

只用 Python 標準函式庫。任何一個來源失敗都不會中斷，
該來源會沿用上一次成功抓到、而且還沒過期的資料。
"""
import calendar
import datetime as dt
import gzip
import html
import io
import json
import pathlib
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from html.parser import HTMLParser
from urllib.parse import urlencode, urljoin, urlsplit

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
TZ = dt.timezone(dt.timedelta(hours=8))
NOW = dt.datetime.now(TZ)
TODAY = NOW.date()
UA = ("Mozilla/5.0 (compatible; taiwan-photo-events/1.0; "
      "+https://github.com/FullFrameGiant/taiwan-photo-events)")

CAL = "https://www.taiwan.net.tw/m1.aspx?sNo=0001019"
CLUB_REST = 6  # 小時
OPEN_DATA = "https://media.taiwan.net.tw/XMLReleaseAll_public/v2.0/Zh_tw/Event-json.zip"

# 名稱出現這些字才視為適合拍照的官方活動
PHOTOGENIC = re.compile(
    r"燈|光節|光影|光雕|煙火|花火|花季|花海|賞花|櫻|梅花|桐花|海芋|繡球|金針|荷|蓮花|菊|芒花|楓|落羽|"
    r"螢|蝶|賞鷹|賞鳥|星空|銀河|日出|夕陽|雲海|熱氣球|風箏|沙雕|地景|藝術季|藝術節|"
    r"媽祖|遶境|繞境|進香|廟會|陣頭|宋江|中元|城隍|元宵|天燈|蜂炮|龍舟|端午|豐年|祭典|耶誕|聖誕|跨年|踩街|嘉年華")
NOT_PHOTO = re.compile(r"馬拉松|路跑|書展|時裝|自行車|論壇|研習|講座|招生|徵才|競賽報名|親子課|工作坊|美食|仙草|學生社團|優惠|補助|抽獎|住宿")
OVERSEAS = re.compile(
    r"日本|北海道|東京|京都|大陸|中國|甘南|新疆|南疆|北疆|青海|西藏|雲南|貴州|四川|東北冬季|呼倫貝爾|內蒙|壩上|"
    r"黃山|霞浦|婺源|寧波|福建|土樓|錢塘江|仙本那|馬來西亞|越南|北越|泰國|緬甸|寮國|柬埔寨|印尼|印度|尼泊爾|"
    r"韓國|冰島|挪威|歐洲|義大利|紐西蘭|澳洲|肯亞|非洲|美國|加拿大|土耳其|蒙古|斯里蘭卡|海外|張家界|桂林")
CLUB_SKIP = re.compile(r"評審|成績|積分|榮譽|會訊|雙月刊|月刊|招生|課程|基礎班|進階班|幹部班|創作班|實戰班|初階班|"
                       r"便當|榮銜|考選|甄試|得獎|入選作品|章程|年度旅遊資訊|人氣獎|結業")


def log(*a):
    print(*a, flush=True)


def fetch(url, tries=2, timeout=40):
    err = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001 - 單一來源失敗要能繼續
            err = e
            time.sleep(3 * (i + 1))
    raise err


def text_of(raw):
    if isinstance(raw, str):
        return raw
    if raw[:2] == b"\x1f\x8b":  # 有些伺服器不管有沒有要求都會壓縮
        raw = gzip.decompress(raw)
    for enc in ("utf-8-sig", "cp950"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def clean(s):
    s = re.sub(r"<!--.*?-->", " ", s, flags=re.S)
    s = re.sub(r"<(script|style)\b.*?</\1>", " ", s, flags=re.S | re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def mkdate(y, m, d):
    y = int(y)
    if y < 1911:
        y += 1911
    try:
        return dt.date(y, int(m), int(d))
    except ValueError:
        return None


# ---------- 日期解析 ----------
SEP = r"\s*[~～〜–—－\-至到]+\s*"
FULL = re.compile(
    r"(?<!\d)(20\d\d|1[0-4]\d)\s*[年./\-]\s*(\d{1,2})\s*[月./\-]\s*(\d{1,2})(?!\d)\s*日?"
    r"(?:\s*[（(][^（）()]{1,8}[)）])?"
    r"(?:" + SEP + r"(?:(20\d\d|1[0-4]\d)\s*[年./\-]\s*)?(?:(\d{1,2})\s*[月./\-]\s*)?(\d{1,2})(?![\d:：])\s*日?)?")
COMPACT8 = re.compile(r"(?<!\d)(20\d\d)([01]\d)([0-3]\d)(?:[-－~～](?:(20\d\d))?([01]\d)([0-3]\d))?(?!\d)")
COMPACT7 = re.compile(r"(?<!\d)(1[0-4]\d)([01]\d)([0-3]\d)(?!\d)")
SHORT = re.compile(r"(?<![\d/.:])(\d{1,2})\s*[/月]\s*(\d{1,2})(?![\d/:：])\s*日?")


def find_ranges(text, base=None):
    """回傳 [(開始, 結束)]，沒有年份時以 base 的年份推算。"""
    out, used = [], []

    def free(m):
        if any(a < m.end() and m.start() < b for a, b in used):
            return False
        used.append(m.span())
        return True

    for m in FULL.finditer(text):
        s = mkdate(*m.group(1, 2, 3))
        if not s or not free(m):
            continue
        e = s
        if m.group(6):
            e = mkdate(m.group(4) or s.year, m.group(5) or s.month, m.group(6)) or s
            if e < s:
                e = s
        out.append((m.start(), s, e))
    for m in COMPACT8.finditer(text):
        s = mkdate(*m.group(1, 2, 3))
        if s and free(m):
            e = mkdate(m.group(4) or s.year, m.group(5), m.group(6)) if m.group(5) else s
            out.append((m.start(), s, e if e and e >= s else s))
    for m in COMPACT7.finditer(text):
        s = mkdate(*m.group(1, 2, 3))
        if s and free(m):
            out.append((m.start(), s, s))
    if base:
        for m in SHORT.finditer(text):
            if not free(m):
                continue
            s = mkdate(base.year, *m.group(1, 2))
            if not s:
                continue
            if s < base - dt.timedelta(days=45):
                s = mkdate(base.year + 1, *m.group(1, 2)) or s
            out.append((m.start(), s, s))
    return [(s, e) for _, s, e in sorted(out)]


def parse_official(text):
    """觀光署活動年曆的日期欄，例如 2027-02-20、2027-02-27。"""
    text = text.strip()
    iso = re.findall(r"(20\d\d)[-/](\d{1,2})[-/](\d{1,2})", text)
    if not iso or re.search(r"[A-Z]{2}\d\d", text):
        return None
    if re.fullmatch(r"20\d\d-\d\d-\d\d(?:、20\d\d-\d\d-\d\d)+", text):
        days = sorted(str(mkdate(*d)) for d in iso)
        return {"s": days[0], "e": days[-1], "days": days}
    last = y = mo = None
    found = []
    for tok in re.split(r"[,、，;；]", text):
        for m in re.finditer(r"(?:(20\d\d)[-/])?(?:(\d{1,2})[-/])?(\d{1,2})(?!\d)", tok):
            y, mo = m.group(1) or y, m.group(2) or mo
            if not (y and mo):
                continue
            d = mkdate(y, mo, m.group(3))
            if d and (last is None or d >= last):
                found.append(d)
                last = d
    return {"s": str(found[0]), "e": str(found[-1])} if found else None


# ---------- 官方活動 ----------
CAL_ITEM = re.compile(
    r'<a[^>]+href="([^"]*lid=(\d+)[^"]*)"[^>]*class="columnBlock-title"[^>]*>(.*?)</a>\s*'
    r'<span class="date">(.*?)</span>', re.S)


def calendar_items(page_html):
    for m in CAL_ITEM.finditer(page_html):
        yield {"name": clean(m.group(3)), "when": clean(m.group(4)), "url": f"{CAL}&lid={m.group(2)}"}


def get_calendar():
    items, pages = [], 1
    n = 1
    while n <= min(pages, 30):
        page = text_of(fetch(CAL + (f"&page={n}" if n > 1 else "")))
        m = re.search(r"目前頁次：\s*\d+\s*/\s*(\d+)", clean(page))
        if m:
            pages = int(m.group(1))
        got = list(calendar_items(page))
        if n == 1 and not got:
            raise RuntimeError("活動年曆頁面格式改變，找不到任何活動")
        items += got
        n += 1
        time.sleep(1)
    return items


def norm(s):
    return re.sub(r"[\s「」『』\-－—~～・·．.()（）]", "", s).replace("臺", "台").replace("𪹚", "火旁")


def wrong_year(name, p):
    """名稱寫 2027、開始日期卻在 2028，多半是來源填錯年份，不採用。"""
    years = [int(y) for y in re.findall(r"20\d\d", name)]
    return bool(p and years and int(p["s"][:4]) > max(years))


def same_event(name, known):
    """開放資料的活動是否已列在年曆（忽略年份、空白與臺台差異）。"""
    n = re.sub(r"20\d\d年?", "", norm(name))
    return any(n == k or (len(k) >= 5 and k in n) or (len(n) >= 5 and n in k) for k in known)


def add_points(extra, source):
    """年曆沒有座標，從開放資料（或上次結果）的同名活動補上；縣市對不上的不採用。"""
    for x in extra:
        for o in source:
            if x.get("pt"):
                break
            key = re.sub(r"20\d\d年?", "", norm(o["name"]))
            if o.get("pt") and key and same_event(x["name"], {key}) and (not x["city"] or not o["city"] or x["city"] == o["city"]):
                x["pt"] = o["pt"]


def match_editions(events, cal):
    matched, hit = {}, set()
    for ev in events:
        for it in cal:
            if any(norm(k) in norm(it["name"]) for k in ev.get("match", [])):
                hit.add(it["url"])
                p = parse_official(it["when"])
                if wrong_year(it["name"], p):
                    p = None
                if not p:
                    continue
                span = (dt.date.fromisoformat(p["e"]) - dt.date.fromisoformat(p["s"])).days
                if dt.date.fromisoformat(p["e"]) >= TODAY and span <= 200:
                    matched.setdefault(ev["id"], []).append(
                        {**p, "url": it["url"], "by": "交通部觀光署", "title": it["name"]})
    return matched, hit


def photogenic(name):
    return bool(PHOTOGENIC.search(name)) and not NOT_PHOTO.search(name)


def extra_from_calendar(cal, hit):
    out = []
    for it in cal:
        if it["url"] in hit or not photogenic(it["name"]):
            continue
        p = parse_official(it["when"])
        if p and not wrong_year(it["name"], p) and dt.date.fromisoformat(p["e"]) >= TODAY:
            out.append({"name": it["name"], **p, "url": it["url"], "city": "", "by": "交通部觀光署"})
    return out


def city_of(rec):
    """LocatedCities 可能是字串、物件或清單，逐一嘗試。"""
    def dig(x):
        if isinstance(x, str):
            m = re.search(r"[一-鿿]{2}[縣市]", x)
            return m.group(0) if m else ""
        if isinstance(x, dict):
            for k in ("City", "Name", "LocatedCity"):
                if k in x and dig(x[k]):
                    return dig(x[k])
        if isinstance(x, list):
            for i in x:
                if dig(i):
                    return dig(i)
        return ""
    return dig(rec.get("LocatedCities")) or dig(rec.get("PostalAddress")) or dig(rec.get("EventName"))


def biggest_list(x):
    best = []
    if isinstance(x, list):
        if x and all(isinstance(i, dict) for i in x) and any("EventName" in i for i in x):
            best = x
        for i in x:
            b = biggest_list(i)
            best = b if len(b) > len(best) else best
    elif isinstance(x, dict):
        for v in x.values():
            b = biggest_list(v)
            best = b if len(b) > len(best) else best
    return best


def point_of(rec):
    """活動座標。超出台灣範圍或沒有填的不採用。"""
    try:
        lat, lng = float(rec.get("PositionLat") or 0), float(rec.get("PositionLon") or 0)
    except (TypeError, ValueError):
        return None
    return [round(lat, 5), round(lng, 5)] if 21.5 < lat < 26.6 and 118 < lng < 122.6 else None


def parse_open_data(raw):
    recs = []
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        for n in z.namelist():
            if n.lower().endswith(".json") and z.getinfo(n).file_size < 200_000_000:
                recs += biggest_list(json.loads(text_of(z.read(n))))
    if not recs:
        raise RuntimeError("開放資料裡找不到活動清單")
    out = []
    for r in recs:
        name = clean(str(r.get("EventName") or ""))
        s, e = str(r.get("StartDateTime") or "")[:10], str(r.get("EndDateTime") or "")[:10]
        if not name or not photogenic(name) or "Cancelled" in str(r.get("EventStatus") or ""):
            continue
        try:
            sd, ed = dt.date.fromisoformat(s), dt.date.fromisoformat(e)
        except ValueError:
            continue
        if ed < TODAY or sd > TODAY + dt.timedelta(days=240) or (ed - sd).days > 200:
            continue
        url = str(r.get("WebsiteURL") or "")
        out.append({"name": name[:60], "s": s, "e": e, "city": city_of(r),
                    "url": url if url.startswith("http") else "", "by": "觀光署開放資料"})
        if point_of(r):
            out[-1]["pt"] = point_of(r)
    return out


def dedupe(extra, events):
    keys = [norm(k) for ev in events for k in ev.get("match", []) + ev.get("dup", []) + [ev["name"]]]
    seen, out = set(), []
    for x in sorted(extra, key=lambda x: x["by"] != "交通部觀光署"):
        n = re.sub(r"^20\d\d(年)?", "", norm(x["name"]))
        if any(k in n for k in keys) or n in seen:
            continue
        seen.add(n)
        out.append(x)
    return sorted(out, key=lambda x: (x["s"], x["e"]))[:80]


# ---------- 攝影學會 ----------
def kind_of(title, hint=""):
    t = hint + title
    if re.search(r"比賽|大賽|徵件|攝影獎|影賽|大會盃", t) and not re.search(r"外拍|拍攝活動", t):
        return "contest"
    if re.search(r"外拍|旅拍|旅遊|拍攝|采風|聯誼", t):
        return "outing"
    if re.search(r"講座|展覽|影展|個展|聯展", t):
        return "talk"
    return ""


class Tokens(HTMLParser):
    """把網頁拆成標籤與文字，不受引號、屬性順序影響，也會略過註解。"""

    def __init__(self, page):
        super().__init__(convert_charrefs=True)
        self.out, self.mute = [], 0
        self.feed(page)
        self.close()

    def handle_starttag(self, tag, attrs):
        self.mute += tag in ("script", "style")
        self.out.append(("<", tag, dict(attrs)))

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.mute:
            self.mute -= 1
        self.out.append((">", tag, None))

    def handle_data(self, data):
        if not self.mute and data.strip():
            self.out.append(("t", data, None))


def squash(s):
    return re.sub(r"\s+", " ", s).strip()


def unexpected(page):
    """抓到的頁面和預期不同時，把標題與大小寫進錯誤訊息，方便判斷原因。"""
    m = re.search(r"<title[^>]*>(.*?)</title>", page, re.S | re.I)
    low = page.lower()
    return RuntimeError(f"找不到任何公告（頁面 {len(page)} 字，標題「{squash(m.group(1))[:40] if m else '無'}」，"
                        f"表格列 {low.count('<tr')}，連結 {low.count('<a ')}/{low.count('</a>')}，「攝影」{page.count('攝影')} 次）")


def table_rows(page):
    """每個表格列：(各格文字, 第一個連結, 連結文字)。"""
    row, cell, link, rows = None, False, False, []
    for kind, val, attrs in Tokens(page).out:
        if kind == "<" and val == "tr":
            row = {"cells": [], "href": "", "text": ""}
            rows.append(row)
            cell = link = False
        elif row is None:
            continue
        elif kind == "<" and val in ("td", "th"):
            row["cells"].append("")
            cell, link = True, False
        elif kind == "<" and val == "a" and attrs.get("href") and not row["href"]:
            row["href"], link = attrs["href"], True
        elif kind == ">" and val == "a":
            link = False
        elif kind == "t" and cell:
            row["cells"][-1] += val
            if link:
                row["text"] += val
    return [([squash(c) for c in r["cells"]], r["href"], squash(r["text"])) for r in rows]


def row_links(page, base):
    """表格列：日期、（類型）、標題連結。完全找不到時視為格式改變。"""
    got = []
    for cells, href, title in table_rows(page):
        if href and cells and re.match(r"20\d\d-\d\d-\d\d$", cells[0]):
            got.append((cells[0], cells[1] if len(cells) > 2 else "",
                        re.sub(r"\s*HOT!\s*$", "", title), urljoin(base, href.strip())))
    if not got:
        raise unexpected(page)
    return got


def month_only(title):
    """標題只寫到月份時，公告保留到那個月底。"""
    m = re.search(r"(20\d\d|1[0-4]\d)\s*年\s*(\d{1,2})\s*月份", title)
    if not m or not 1 <= int(m.group(2)) <= 12:
        return {}
    d = mkdate(m.group(1), m.group(2), 1)
    return {"until": str(d.replace(day=calendar.monthrange(d.year, d.month)[1]))}


DEADLINE = re.compile(r"徵件|收件|截止|徵選時間|投件期間|報名期間")
WHEN = re.compile(r"日期|拍攝時間|活動時間|集合時間|活動行程|梯次|展期|時間")


def detail_dates(body, kind, posted):
    """從內文找截止日或活動日。"""
    lines = [l for l in re.split(r"\n|。|※", body) if l.strip()]
    if kind == "contest":
        ds = [e for l in lines if DEADLINE.search(l) for _, e in find_ranges(l, posted)]
        if ds:
            return {"deadline": str(max(ds))}
    for l in lines:
        if WHEN.search(l) and not re.search(r"評審|公告日", l):
            r = [x for x in find_ranges(l, posted) if x[1] >= posted]
            if r:
                return {"s": str(r[0][0]), "e": str(r[0][1])}
    return {}


def body_lines(page):
    page = re.sub(r"<(br|/p|/div|/li|/tr|/h\d)[^>]*>", "\n", page, flags=re.I)
    return "\n".join(clean(l) for l in page.split("\n"))


def club_item(org, kind, title, url, posted, **dates):
    return {"org": org, "kind": kind, "title": title, "url": url, "posted": str(posted), **dates}


def title_dates(title, kind, posted):
    r = find_ranges(title, posted)
    if not r:
        return {}
    s, e = r[0]
    if kind == "contest" or "截止" in title:
        return {"deadline": str(max(x[1] for x in r))}
    return {"s": str(s), "e": str(e)}


def taichung():
    org, out, seen = "臺中市攝影學會", [], set()
    base = "https://www.taichungphoto.org.tw/"
    for path in ("news/news.php", "activity/activity.php"):
        try:
            rows = row_links(text_of(fetch(base + path)), base + path)
        except Exception as e:  # noqa: BLE001 - 活動頁可能本來就沒有公告，最新消息頁一定要有
            if path.startswith("news/"):
                raise
            log("  略過", path, repr(e)[:120])
            continue
        for posted, typ, title, url in rows:
            p = dt.date.fromisoformat(posted)
            kind = kind_of(title, typ)
            if typ in ("公告", "研習班資訊", "研習班課程", "臺中沙龍", "會員月賽") and not re.search(r"拍攝活動|外拍", title):
                continue
            if not kind or url in seen or CLUB_SKIP.search(title) or (TODAY - p).days > 200:
                continue
            seen.add(url)
            d = {}
            try:
                d = detail_dates(body_lines(text_of(fetch(url))), kind, p)
                time.sleep(1)
            except Exception as e:  # noqa: BLE001
                log("  內文讀取失敗", url, repr(e)[:80])
            out.append(club_item(org, kind, title, url, posted, **(d or title_dates(title, kind, p) or month_only(title))))
    return out


def newtaipei():
    org, out = "新北市攝影學會", []
    for mode, hint in (("outdoor", "外拍"), ("competition", "比賽"), ("exchange", "展覽")):
        base = f"http://www.tcps.org.tw/news.php?mode={mode}"
        try:
            rows = row_links(text_of(fetch(base)), base)
        except RuntimeError:
            if mode == "exchange":
                continue
            raise
        for posted, _, title, url in rows:
            p = dt.date.fromisoformat(posted)
            if CLUB_SKIP.search(title) or re.search(r"評比|雙月賽|沙龍", title) or (TODAY - p).days > 400:
                continue
            kind = {"外拍": "outing", "比賽": "contest", "展覽": "talk"}[hint]
            out.append(club_item(org, kind, title, url, posted, **title_dates(title, kind, p)))
        time.sleep(1)
    return out


LABELLED = re.compile(r"([\u4e00-\u9fff]{2,8})\s*[-－–—]\s*(.+?)\s*(?:[(（]\s*(20\d\d[^()（）]*)[)）])?\s*$")


def labelled_links(page):
    """首頁格式：一列一則「攝影比賽-標題(2026.12.21)」。整列一起讀，連結沒有關閉也不影響。"""
    out, seen = [], set()
    for cells, href, _ in table_rows(page):
        m = next((m for m in map(LABELLED.match, cells) if m), None)
        if m and href and href not in seen:
            seen.add(href)
            out.append((m.group(1), href.strip(), m.group(2), m.group(3) or ""))
    return out


def taipei():
    org, out = "台北攝影學會", []
    base = "http://www.photo.org.tw/default.aspx"
    page = text_of(fetch(base))
    links = labelled_links(page)
    if not links:
        raise unexpected(page)
    for typ, href, title, when in links:
        kind = kind_of(title, typ)
        if not kind or CLUB_SKIP.search(title):
            continue
        r, d = find_ranges(when), {}
        if r:
            d = {"deadline": str(r[-1][1])} if kind == "contest" else {"s": str(r[0][0]), "e": str(r[0][1])}
        if kind == "contest" and "徵件開始" in title:
            d = {}
        out.append(club_item(org, kind, title, urljoin(base, href), TODAY, **d))
    return out


def taoyuan():
    org, out = "桃園攝影學會", []
    root = ET.fromstring(fetch("https://www.tps.tw/feed/"))
    for it in root.iter("item"):
        title, url = clean(it.findtext("title") or ""), (it.findtext("link") or "").strip()
        try:
            p = dt.datetime.strptime((it.findtext("pubDate") or "")[5:16], "%d %b %Y").date()
        except ValueError:
            p = TODAY
        kind = kind_of(title)
        if not kind or CLUB_SKIP.search(title) or (TODAY - p).days > 300:
            continue
        body = it.findtext("{http://purl.org/rss/1.0/modules/content/}encoded") or it.findtext("description") or ""
        out.append(club_item(org, kind, title, url, p, **(detail_dates(body_lines(body), kind, p) or title_dates(title, kind, p))))
    return out


def changhua():
    org, out, seen = "彰化縣攝影學會", [], set()
    base = "http://www.changhuaphoto.org.tw/main.php?fid=01"
    page = text_of(fetch(base))
    links = re.findall(r'<a[^>]+href="([^"]*news_id=\d+[^"]*)"[^>]*>(.*?)</a>(.{0,200})', page, re.S)
    if not links:
        raise RuntimeError("最新訊息格式改變")
    for href, title, tail in links:
        title = clean(title)
        d = re.search(r"20\d\d-\d\d-\d\d", title + clean(tail))
        url = urljoin(base, html.unescape(href))
        if not title or url in seen or not d:
            continue
        seen.add(url)
        p, kind = dt.date.fromisoformat(d.group(0)), kind_of(title)
        if not kind or CLUB_SKIP.search(title) or (TODAY - p).days > 120:
            continue
        dates = {}
        try:
            body = body_lines(text_of(fetch(url)))
            dates = detail_dates(body.split("詳文", 1)[-1], kind, p)
            time.sleep(1)
        except Exception as e:  # noqa: BLE001
            log("  內文讀取失敗", url, repr(e)[:80])
        out.append(club_item(org, kind, title, url, p, **(dates or title_dates(title, kind, p) or month_only(title))))
    return out


CLUBS = {"臺中市攝影學會": taichung, "台北攝影學會": taipei, "新北市攝影學會": newtaipei,
         "桃園攝影學會": taoyuan, "彰化縣攝影學會": changhua}


def alive(it):
    """還沒過期；沒有日期的只保留最近 45 天公布的。"""
    end = it.get("deadline") or it.get("e") or it.get("until")
    if end:
        return end >= str(TODAY)
    return (TODAY - dt.date.fromisoformat(it["posted"])).days <= 45


# ---------- 流星雨：天文館預報與新聞搜尋 ----------
SKY = "https://tam.gov.taipei/OpenData.aspx?SN=D386D761E24960D0"
GDELT = "https://api.gdeltproject.org/api/v2/doc/doc?"
SHOWERS = {"qua": "象限儀", "lyr": "天琴", "per": "英仙", "dra": "天龍", "ori": "獵戶", "leo": "獅子", "gem": "雙子", "urs": "小熊"}
MEDIA = {"cna.com.tw": "中央社", "ltn.com.tw": "自由時報", "udn.com": "聯合新聞網", "yahoo.com": "Yahoo 新聞", "ettoday.net": "ETtoday",
         "tvbs.com.tw": "TVBS 新聞", "setn.com": "三立新聞", "chinatimes.com": "中時新聞網", "nownews.com": "NOWnews", "pts.org.tw": "公視新聞",
         "ttv.com.tw": "台視新聞", "cts.com.tw": "華視新聞", "ctwant.com": "CTWANT", "newtalk.tw": "Newtalk", "storm.mg": "風傳媒",
         "ebc.net.tw": "東森新聞", "mirrormedia.mg": "鏡週刊", "businesstoday.com.tw": "今周刊", "businessweekly.com.tw": "商業周刊",
         "ctee.com.tw": "工商時報", "taiwanhot.net": "台灣好新聞", "pchome.com.tw": "PChome 新聞", "yam.com": "蕃新聞", "epochtimes.com": "大紀元"}


NOT_SKY = re.compile(r"《[^》]*流星雨[^》]*》|流星花園|偶像|歌手|歌曲|專輯|演唱|單曲|翻唱|手遊|遊戲|劇組|F4")
IS_SKY = re.compile(r"座|極大|天文|天象|觀星|追星|觀賞|觀測|夜空|星空|每小時|火流星|肉眼|\d\s*[/月]\s*\d")


def about_sky(title, url):
    """「流星雨」也是歌名與劇情用語，只留天文報導。"""
    host = urlsplit(url).hostname or ""
    return "流星雨" in title and bool(IS_SKY.search(title)) and not NOT_SKY.search(title) and not re.match(r"(ent|star|game|stars)\.", host)


def shower_of(title, day, peaks=()):
    """判斷報導講的是哪一場：先看星座名稱，再看標題裡的日期、月份，都沒有就算發布後最近的一場。"""
    for sid, name in SHOWERS.items():
        if name in title:
            return sid
    m = re.search(r"(\d{1,2})\s*(?:月|/\d)", title)
    month = int(m.group(1)) if m and 1 <= int(m.group(1)) <= 12 else 0
    if "寶瓶" in title:
        return "sda" if "δ" in title or "南流星雨" in title or (month or day.month) > 6 else "eta"
    for m in re.finditer(r"(\d{1,2})\s*[/月]\s*(\d{1,2})", title):
        for sid, d, _ in peaks:
            if (d.month, d.day) == (int(m.group(1)), int(m.group(2))):
                return sid
    same = [x for x in peaks if x[1].month == month]
    if same:
        return max(same, key=lambda x: x[2])[0]
    ahead = [x for x in peaks if x[1] >= day and x[2] >= 18]
    return min(ahead, key=lambda x: x[1])[0] if ahead and not month else ""


def museum():
    """臺北市立天文館「天象預報」開放資料。內文可能有沒跳脫的引號，所以逐筆讀，不用 json 解析。"""
    page = text_of(fetch(SKY))
    recs = re.findall(r'"Source":\s*"([^"]*)",\s*"title":\s*"(.*?)",\s*"內容":\s*"(.*?)"\s*[,}]\s*\n', page, re.S)
    if not recs:
        raise unexpected(page)
    out = []
    for url, title, body in recs:
        r = find_ranges(title)
        if "流星雨" not in title or "白晝" in title or not r:
            continue
        d, body = r[0][0], squash(html.unescape(re.sub(r"<[^>]+>", " ", body)).replace("\\n", " ").replace("\\r", " "))
        if not TODAY - dt.timedelta(days=2) <= d <= TODAY + dt.timedelta(days=120):
            continue
        say = [x for x in re.split(r"[。；]", body) if "極大" in x and re.search(r"\d\s*(?:日|時|點)", x)]
        say.sort(key=lambda x: not re.search(r"\d\s*(?:時|點|:\d\d)", x))
        out.append({"id": shower_of(title, d), "date": str(d), "title": re.sub(r"\s*★+\s*$", "", re.sub(r"^[\d/]+\s*", "", title)),
                    "url": url, "say": re.sub(r"^(.{20,80})，.*$", r"\1", say[0].strip()) if say else ""})
    return out


def meteor_news(peaks):
    """GDELT 開放新聞搜尋：近三個月台灣媒體標題含「流星雨」的報導。

    加上國家或時間條件時，對方會回傳空的結果，所以抓全部再自己挑。
    對方限制頻率，被擋就等久一點再試。
    """
    q = urlencode({"query": '"meteor shower"', "mode": "artlist", "format": "json", "maxrecords": 250, "sort": "datedesc"})
    err = None
    for wait in (0, 15, 30, 60, 90):
        time.sleep(wait)
        try:
            data = json.loads(text_of(fetch(GDELT + q, tries=1, timeout=90)), strict=False)
            break
        except Exception as e:  # noqa: BLE001
            err = e
            log("  新聞搜尋稍後再試", repr(e)[:80])
    else:
        raise err
    arts = data.get("articles") or []
    if not arts:
        raise RuntimeError("新聞搜尋沒有回傳任何報導，條件可能失效")
    out, seen = [], set()
    for a in arts:
        title = squash(html.unescape(a.get("title", "")))
        title = re.sub(r"(?<=[\u3000-\u303f\uff00-\uffef])\s+|\s+(?=[\u3000-\u303f\uff00-\uffef])", "", title)
        title = re.sub(r"\s*[|｜_]\s*[^|｜_]{1,14}$", "", title)
        title = re.sub(r"(?<=\d)\s*/\s*(?=\d)", "/", title)
        m = re.match(r"(20\d\d)(\d\d)(\d\d)", a.get("seendate", ""))
        host = urlsplit(a.get("url", "")).hostname or ""
        name = next((v for d, v in MEDIA.items() if host == d or host.endswith("." + d)), "")
        if not about_sky(title, a.get("url", "")) or not m or not (name or host.endswith(".tw") or a.get("sourcecountry") == "Taiwan"):
            continue
        k = norm(title)[:16]
        if k in seen:
            continue
        seen.add(k)
        day = mkdate(*m.groups())
        out.append({"id": shower_of(title, day, peaks), "title": title[:80], "date": str(day),
                    "src": name or re.sub(r"^www\.", "", host), "url": a["url"]})
    log("  新聞", len(arts), "則，台灣的流星雨報導", len(out), "則")
    return out


def recent(stamp, hours):
    try:
        return NOW.replace(tzinfo=None) - dt.datetime.strptime(stamp, "%Y-%m-%d %H:%M") < dt.timedelta(hours=hours)
    except (TypeError, ValueError):
        return False


def main():
    events = json.loads((DATA / "events.json").read_text("utf-8"))["events"]
    path = DATA / "auto.json"
    old = json.loads(path.read_text("utf-8")) if path.exists() else {}
    old_src = {s["name"]: s for s in old.get("sources", [])}
    stamp = NOW.strftime("%Y-%m-%d %H:%M")
    sources, res = [], {"matched": old.get("matched", {}), "extra": [], "clubs": []}

    def run(name, url, fn, count):
        try:
            v = fn()
            sources.append({"name": name, "url": url, "ok": True, "n": count(v), "at": stamp, "tried": stamp})
            log("OK ", name, count(v))
            return v
        except Exception as e:  # noqa: BLE001
            last = old_src.get(name, {}).get("at", "")
            sources.append({"name": name, "url": url, "ok": False, "n": 0, "at": last, "tried": stamp, "err": type(e).__name__})
            log("ERR", name, repr(e)[:200])
            return None

    cal = run("觀光署活動年曆", CAL, get_calendar, len)
    if cal is not None:
        res["matched"], hit = match_editions(events, cal)
        res["extra"] += extra_from_calendar(cal, hit)
    else:
        res["extra"] += [x for x in old.get("extra", []) if x["by"] == "交通部觀光署" and x["e"] >= str(TODAY)]
    known = {re.sub(r"20\d\d年?", "", norm(it["name"])) for it in cal or []} - {""}
    od = run("觀光署開放資料", "https://data.gov.tw/dataset/7778", lambda: parse_open_data(fetch(OPEN_DATA, timeout=120)), len)
    # 開放資料一定要填起訖日，年曆寫「時間未定」的活動會被填上暫定日期，所以年曆有列的一律以年曆為準
    res["extra"] += [x for x in od if not same_event(x["name"], known) and not wrong_year(x["name"], x)] if od is not None and cal is not None else \
        [x for x in old.get("extra", []) if x["by"] == "觀光署開放資料" and x["e"] >= str(TODAY)]
    res["extra"] = dedupe(res["extra"], events)
    add_points(res["extra"], (od or []) + old.get("extra", []))

    peaks = [(ev["meteor"]["id"], dt.date.fromisoformat(x["peak"][:10]), ev["meteor"]["zhr"]) for ev in events if ev.get("meteor") for x in ev["editions"]]
    was = old.get("meteor", {})
    sky = run("臺北市立天文館天象預報", "https://tam.gov.taipei/News.aspx?n=B64052C7930D4913&sms=2CF1F5E2E0B96411", museum, len)
    if sky is None:
        sky = [x for x in was.get("sky", []) if x["date"] >= str(TODAY - dt.timedelta(days=2))]
    got = run("流星雨新聞搜尋（GDELT）", "https://www.gdeltproject.org/", lambda: meteor_news(peaks), len) or []
    urls = {x["url"] for x in got}
    news = got + [x for x in was.get("news", []) if x["url"] not in urls]
    news = [x for x in news if x["date"] >= str(TODAY - dt.timedelta(days=60)) and about_sky(x["title"], x["url"])]
    res["meteor"] = {"sky": sky, "news": sorted(news, key=lambda x: x["date"], reverse=True)[:60]}

    home = {"臺中市攝影學會": "https://www.taichungphoto.org.tw/", "台北攝影學會": "http://www.photo.org.tw/",
            "新北市攝影學會": "http://www.tcps.org.tw/", "桃園攝影學會": "https://www.tps.tw/",
            "彰化縣攝影學會": "http://www.changhuaphoto.org.tw/"}
    for name, fn in CLUBS.items():
        # 學會網站都是小主機：六小時內抓過就不再去，避免手動連按時造成負擔或被擋
        prev = old_src.get(name, {})
        if recent(max(prev.get("tried", ""), prev.get("at", "")), CLUB_REST):
            log("略過", name, "六小時內抓過")
            sources.append(prev)
            res["clubs"] += [c for c in old.get("clubs", []) if c["org"] == name and alive(c)]
            continue
        got = run(name, home[name], fn, len)
        if got is None:
            got = [c for c in old.get("clubs", []) if c["org"] == name]
        res["clubs"] += [c for c in got if alive(c) and not OVERSEAS.search(c["title"])]
    res["clubs"].sort(key=lambda c: c.get("deadline") or c.get("s") or "9999")

    out = {"generated": stamp, **res, "sources": sources}
    path.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", "utf-8")
    log("寫入", path, path.stat().st_size, "bytes；活動", len(res["extra"]), "學會", len(res["clubs"]))
    if not any(s["ok"] for s in sources):
        log("所有來源都失敗，沿用舊資料")
    return 0


if __name__ == "__main__":
    sys.exit(main())
