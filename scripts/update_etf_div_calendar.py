#!/usr/bin/env python3
"""
update_etf_div_calendar.py — FlowSystem SYS_07 全市場 ETF 精準配息日曆與組成資料庫建置腳本 (v4)

功能：
1. 從 etf_scale_db.json 與 etf_holdings_db.json 收集全市場台股 ETF 代號（上市＋上櫃／債券）。
2. 增量合併既有 etf_div_calendar.json（保留全部既有歷史與既有配息組成欄位，不覆蓋遺失）。
3. 抓取全歷史與最新預告之精準除息交易日 (ex)、收益分配發放日 (pay) 與每單位配息金額 (div)：
   - 上市歷史（雙軌）：
     (a) 證交所 ETF 收益分配表 (twse.com.tw/rwd/zh/ETF/etfDiv)
     (b) 證交所除權息計算結果表 (twse.com.tw/rwd/zh/exRight/TWT49U) 備援
   - 上市預告（未來除息日）：
     證交所 OpenAPI 除權除息預告表 (openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL)
     與 RWD TWT48U 備援（確保尚未除息的未來日期如 00919 12/16 即時入庫）
   - 上櫃／債券歷史與預告：
     櫃買中心除權息結果表 (exDailyQ) ＋ 櫃買 OpenAPI 除權除息預告表 (tpex_exright_prepost)
   - 證交所 ETF e添富「收益分配重大消息」爬蟲：
     自動解析第二階段實際收益分配公告內文，擷取精準除息日、發放日、每單位配息金額與
     官方 4 項配息組成占比：
       * c54：股利所得占比 (%)
       * int：利息所得占比 (%)
       * eq ：收益平準金占比 (%)
       * cap：已實現資本利得占比 (%)
   - 全市場補齊：FinMind TaiwanStockDividend 補齊所有尚未取得發放日或未收錄之 ETF。
4. 產出輕量靜態 etf_div_calendar.json，供 SYS_07 Page 9「ETF 配息日曆」開啟即 0 秒顯示。

使用方式：
  python update_etf_div_calendar.py
  python update_etf_div_calendar.py --full-backfill
"""

from __future__ import annotations

import argparse
import datetime as dt
import html as html_lib
import json
import os
import re
import ssl
import sys
import time
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Set, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ETF_CODE_RE = re.compile(r"^00[0-9A-Z]{2,6}$")
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)


def http_get_text(url: str, timeout: int = 25, referer: str = "", accept: str = "*/*") -> Optional[str]:
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": accept,
        "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
    }
    if referer:
        headers["Referer"] = referer
        parsed = urllib.parse.urlparse(referer)
        headers["Origin"] = f"{parsed.scheme}://{parsed.netloc}"

    req = urllib.request.Request(url, headers=headers)
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except Exception as exc:
        print(f"[WARN] GET failed ({url[:95]}...): {exc}")
        return None


def http_get_json(url: str, timeout: int = 25, referer: str = "") -> Optional[Any]:
    raw = http_get_text(
        url,
        timeout=timeout,
        referer=referer,
        accept="application/json, text/javascript, */*; q=0.01",
    )
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception as exc:
        print(f"[WARN] JSON parse failed ({url[:95]}...): {exc}")
        return None


def parse_roc_or_iso_date(raw: Any) -> str:
    s = str(raw or "").strip()
    if not s:
        return ""
    # YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
    m = re.match(r"^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    # YYYYMMDD
    m = re.match(r"^(\d{4})(\d{2})(\d{2})$", s)
    if m and 1990 <= int(m.group(1)) <= 2099:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    # ROC 7-digit compact: 1151216 -> 2026-12-16
    m = re.match(r"^(\d{3})(\d{2})(\d{2})$", s)
    if m and 80 <= int(m.group(1)) <= 200:
        return f"{int(m.group(1)) + 1911:04d}-{m.group(2)}-{m.group(3)}"
    # ROC delimited: 115/12/16 or 115年12月16日 or 115.12.16
    m = re.match(r"^(\d{2,3})\s*[年\/\-\.]\s*(\d{1,2})\s*[月\/\-\.]\s*(\d{1,2})\s*日?$", s)
    if m:
        return f"{int(m.group(1)) + 1911:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return ""


def parse_float_safe(raw: Any) -> Optional[float]:
    if raw is None:
        return None
    s = str(raw).strip().replace(",", "").replace("%", "")
    if not s or s in ("-", "--", "N/A", "不適用", "無") or "待公告" in s:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def collect_etf_codes(scale_path: str, holdings_path: str) -> Set[str]:
    codes: Set[str] = set()
    if os.path.exists(scale_path):
        try:
            with open(scale_path, "r", encoding="utf-8") as f:
                db = json.load(f)
            for c in (db.get("catalog") or {}).keys():
                cu = str(c).strip().upper()
                if ETF_CODE_RE.match(cu):
                    codes.add(cu)
            for mdata in (db.get("months") or {}).values():
                for c in (mdata.get("items") or {}).keys():
                    cu = str(c).strip().upper()
                    if ETF_CODE_RE.match(cu):
                        codes.add(cu)
        except Exception as exc:
            print(f"[WARN] Failed reading {scale_path}: {exc}")

    if os.path.exists(holdings_path):
        try:
            with open(holdings_path, "r", encoding="utf-8") as f:
                hdb = json.load(f)
            for c in (hdb.get("etfs") or hdb.get("items") or {}).keys():
                cu = str(c).strip().upper()
                if ETF_CODE_RE.match(cu):
                    codes.add(cu)
        except Exception as exc:
            print(f"[WARN] Failed reading {holdings_path}: {exc}")

    return codes


def load_existing_calendar(out_path: str) -> Dict[str, Dict[str, Dict[str, Any]]]:
    store: Dict[str, Dict[str, Dict[str, Any]]] = {}
    if not os.path.exists(out_path):
        return store
    try:
        with open(out_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        items = data.get("items") or {}
        for code, obj in items.items():
            cu = str(code).strip().upper()
            ev_list = obj.get("events") if isinstance(obj, dict) else (obj if isinstance(obj, list) else [])
            if not isinstance(ev_list, list):
                continue
            bucket = store.setdefault(cu, {})
            for ev in ev_list:
                ex = parse_roc_or_iso_date(ev.get("ex"))
                if ex:
                    bucket[ex] = dict(ev, ex=ex)
    except Exception as exc:
        print(f"[WARN] Could not load existing {out_path}: {exc}")
    return store


def merge_event(store: Dict[str, Dict[str, Dict[str, Any]]], code: str, ev: Dict[str, Any]) -> None:
    cu = str(code).strip().upper()
    if not ETF_CODE_RE.match(cu):
        return
    ex = parse_roc_or_iso_date(ev.get("ex"))
    if not ex:
        return
    bucket = store.setdefault(cu, {})
    prev = bucket.get(ex, {})
    merged = dict(prev)
    merged["ex"] = ex
    for k in ("pay", "rec"):
        v = parse_roc_or_iso_date(ev.get(k))
        if v:
            merged[k] = v
    div_raw = ev.get("div")
    if div_raw is not None and float(div_raw) > 0:
        merged["div"] = round(float(div_raw), 6)
        merged.pop("pending", None)
    elif ev.get("pending") and not merged.get("div"):
        merged["pending"] = True
    pre_raw = ev.get("prePrice")
    if pre_raw is not None:
        try:
            pre_f = float(pre_raw)
            if pre_f > 0:
                merged["prePrice"] = round(pre_f, 2)
        except (TypeError, ValueError):
            pass
    for ck in ("c54", "cap", "eq", "int"):
        if ev.get(ck) is not None:
            merged[ck] = round(float(ev[ck]), 2)
    if ev.get("src"):
        if not merged.get("src") or ev["src"] in ("TWSE_ANN", "TWSE"):
            merged["src"] = ev["src"]
    bucket[ex] = merged


def parse_composition_from_text(text: str) -> Dict[str, float]:
    """Extract 4 official ETF dividend composition percentages from TWSE/MOPS announcement text."""
    if not text:
        return {}
    clean = html_lib.unescape(text)
    clean = re.sub(r"<[^>]+>", " ", clean)
    clean = re.sub(r"\s+", " ", clean)
    res: Dict[str, float] = {}

    patterns = {
        "c54": [
            r"股利(?:或盈餘|\(盈餘\))?所得(?:\([^)]{0,24}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
            r"(?:股利或盈餘所得|國內股利所得|股利所得|54C)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%",
        ],
        "int": [
            r"(?:海外|境外)?利息所得(?:\([^)]{0,24}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
            r"(?:利息所得|海外利息所得|境外利息|5A)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%",
        ],
        "eq": [
            r"收益(?:分配)?平準金(?:\([^)]{0,24}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
            r"(?:收益平準金|收益分配平準金)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%",
        ],
        "cap": [
            r"(?:已實現)?資本利得(?:\([^)]{0,30}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
            r"(?:已實現資本利得|資本損益平準金|國內財產交易所得|財產交易所得|76)[^0-9%]{0,40}(\d+(?:\.\d+)?)\s*%",
        ],
    }
    for key, pats in patterns.items():
        for pat in pats:
            m = re.search(pat, clean)
            if m:
                val = parse_float_safe(m.group(1))
                if val is not None and 0.0 <= val <= 100.0:
                    res[key] = round(val, 2)
                    break
    return res


def parse_announcement_detail_html(raw_html: str, fallback_code: str = "") -> Optional[Tuple[str, Dict[str, Any]]]:
    """Parse TWSE ETF e添富 announcement detail HTML for ex/pay/rec/div + 4 composition percentages."""
    if not raw_html:
        return None
    clean = html_lib.unescape(raw_html)
    clean = re.sub(r"<script[^>]*>.*?</script>", " ", clean, flags=re.I | re.S)
    clean = re.sub(r"<style[^>]*>.*?</style>", " ", clean, flags=re.I | re.S)
    clean = re.sub(r"<[^>]+>", " ", clean)
    clean = re.sub(r"\s+", " ", clean)

    code = fallback_code.strip().upper()
    if not ETF_CODE_RE.match(code):
        mc = re.search(r"(?:證券代號|基金代號|代號)\s*[:：]?\s*(00[0-9A-Z]{2,6})", clean)
        if mc:
            code = mc.group(1).upper()
    if not ETF_CODE_RE.match(code):
        return None

    m_ex = re.search(r"除息交易日\s*[:：]\s*([0-9]{2,4}[\/\-\.年][0-9]{1,2}[\/\-\.月][0-9]{1,2}日?)", clean)
    ex = parse_roc_or_iso_date(m_ex.group(1)) if m_ex else ""
    if not ex:
        return None

    m_pay = re.search(r"收益分配發放日\s*[:：]\s*([0-9]{2,4}[\/\-\.年][0-9]{1,2}[\/\-\.月][0-9]{1,2}日?)", clean)
    pay = parse_roc_or_iso_date(m_pay.group(1)) if m_pay else ""

    m_rec = re.search(r"收益分配基準日\s*[:：]\s*([0-9]{2,4}[\/\-\.年][0-9]{1,2}[\/\-\.月][0-9]{1,2}日?)", clean)
    rec = parse_roc_or_iso_date(m_rec.group(1)) if m_rec else ""

    div_val: Optional[float] = None
    # Pattern 1: 每受益權單位(實際)?(將)?(配發|發放)(金額)?...新台幣 X.XX 元
    m_div1 = re.search(
        r"每受益權單位(?:實際)?(?:配發金額|將發放|將配發|發放|配發)[^0-9]{0,20}(?:新[臺台]幣)?\s*(\d+(?:\.\d+)?)\s*元",
        clean,
    )
    if m_div1:
        div_val = parse_float_safe(m_div1.group(1))
    if div_val is None:
        # Pattern 2: 每1,000個受益權單位分配現金收益新台幣 730 元 -> 0.73
        m_div2 = re.search(
            r"每(?:1,?000|壹仟)個受益權單位分配現金收益(?:新[臺台]幣)?\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*元",
            clean,
        )
        if m_div2:
            v1000 = parse_float_safe(m_div2.group(1))
            if v1000 is not None and v1000 > 0:
                div_val = round(v1000 / 1000.0, 6)

    comp = parse_composition_from_text(clean)
    ev: Dict[str, Any] = {"ex": ex, "pay": pay, "rec": rec, "src": "TWSE_ANN"}
    if div_val is not None and div_val > 0:
        ev["div"] = div_val
    ev.update(comp)
    return code, ev


def has_recent_composition(store: Dict[str, Dict[str, Dict[str, Any]]], code: str, ann_date_iso: str) -> bool:
    """Check if store already has composition data for this ETF around the announcement date."""
    bucket = store.get(code)
    if not bucket or not ann_date_iso:
        return False
    try:
        ann_dt = dt.date.fromisoformat(ann_date_iso)
    except ValueError:
        return False
    for ex_str, ev in bucket.items():
        if not any(ev.get(k) is not None for k in ("c54", "cap", "eq", "int")):
            continue
        try:
            ex_dt = dt.date.fromisoformat(ex_str)
            if -5 <= (ex_dt - ann_dt).days <= 25:
                return True
        except ValueError:
            continue
    return False


def fetch_twse_etf_announcements_composition(
    store: Dict[str, Dict[str, Dict[str, Any]]],
    max_pages: int = 8,
    max_details: int = 260,
) -> Tuple[int, int]:
    """
    Crawl TWSE ETF e添富 distribution announcements (SSR HTML) to capture:
    1. Official 4-component breakdown (c54, int, eq, cap) from 2nd-stage announcements
    2. Upcoming ex-dividend / pay dates & actual amounts (including 00919, etc.)
    """
    base = "https://www.twse.com.tw"
    list_referer = "https://www.twse.com.tw/zh/ETFortune/announcementList?type=distribution"
    candidates: List[Tuple[str, str, str, bool]] = []  # (url, fund_code, ann_date_iso, is_stage2)
    seen_urls: Set[str] = set()

    offset = 0
    for page in range(max_pages):
        list_url = f"{base}/zh/ETFortune/announcementList?max=10&offset={offset}&type=distribution"
        raw = http_get_text(list_url, timeout=25, referer=list_referer, accept="text/html,*/*")
        if not raw:
            break

        # Extract <a ... href="...announcement?...">Title</a>
        matches = re.findall(
            r'href=["\']([^"\']*ETFortune/announcement\?[^"\']+)["\'][^>]*>(.*?)</a>',
            raw,
            flags=re.I | re.S,
        )
        if not matches:
            break

        # Advance offset by actual unique announcement rows on this page (prevents skipping!)
        page_unique_hrefs: Set[str] = set()
        page_new_candidates = 0
        for href_raw, title_raw in matches:
            href = html_lib.unescape(href_raw).strip()
            full_url = href if href.startswith("http") else urllib.parse.urljoin(base, href)
            page_unique_hrefs.add(full_url)
            if full_url in seen_urls:
                continue
            seen_urls.add(full_url)

            qs = urllib.parse.parse_qs(urllib.parse.urlparse(full_url).query)
            fund = (qs.get("fund") or [""])[0].strip().upper()
            ann_d = parse_roc_or_iso_date((qs.get("date") or [""])[0])
            title_txt = re.sub(r"<[^>]+>", "", html_lib.unescape(title_raw)).strip()

            if fund and not ETF_CODE_RE.match(fund):
                continue
            # Prioritize 2nd-stage actual announcements (contain composition %)
            is_stage2 = any(k in title_txt for k in ("實際配發", "實際收益分配", "實際分配", "收益分配實際", "決定做成日", "評價每受益權單位"))
            is_relevant = is_stage2 or any(k in title_txt for k in ("收益分配", "配發金額", "預估收益分配", "配息金額"))
            if not is_relevant:
                continue
            if fund and ann_d and has_recent_composition(store, fund, ann_d):
                continue

            candidates.append((full_url, fund, ann_d, is_stage2))
            page_new_candidates += 1

        step = max(1, len(page_unique_hrefs))
        offset += step
        time.sleep(0.20)

    # Fetch stage-2 actual announcements first so composition % is maximized within budget
    candidates.sort(key=lambda x: (0 if x[3] else 1, x[2] or ""), reverse=False)
    # Within stage-2, newest date first
    stage2 = sorted([c for c in candidates if c[3]], key=lambda x: x[2] or "", reverse=True)
    stage1 = sorted([c for c in candidates if not c[3]], key=lambda x: x[2] or "", reverse=True)
    ordered = (stage2 + stage1)[:max_details]

    merged_cnt = 0
    comp_cnt = 0
    for url, fund, _ann_d, _is_s2 in ordered:
        detail_html = http_get_text(url, timeout=20, referer=list_referer, accept="text/html,*/*")
        if detail_html:
            parsed = parse_announcement_detail_html(detail_html, fallback_code=fund)
            if parsed:
                c_code, ev = parsed
                merge_event(store, c_code, ev)
                merged_cnt += 1
                if any(ev.get(k) is not None for k in ("c54", "cap", "eq", "int")):
                    comp_cnt += 1
        time.sleep(0.22)

    print(f"[INFO] TWSE ETFortune announcements: checked {len(ordered)}/{len(candidates)} -> {merged_cnt} events merged, {comp_cnt} with 4-item composition.")
    return merged_cnt, comp_cnt


def fetch_twse_twt48u_upcoming(store: Dict[str, Dict[str, Dict[str, Any]]]) -> int:
    """Fetch upcoming TWSE ex-dividend announcements via OpenAPI TWT48U_ALL (+ RWD fallback)."""
    added = 0
    data = http_get_json("https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL", timeout=25)
    if isinstance(data, list) and data:
        for row in data:
            if not isinstance(row, dict):
                continue
            code = str(row.get("Code") or "").strip().upper()
            if not ETF_CODE_RE.match(code):
                continue
            ex = parse_roc_or_iso_date(row.get("Date"))
            if not ex:
                continue
            div_val = parse_float_safe(row.get("CashDividend"))
            ev: Dict[str, Any] = {"ex": ex, "src": "TWSE_TWT48U"}
            if div_val is not None and div_val > 0:
                ev["div"] = div_val
            else:
                ev["pending"] = True
            merge_event(store, code, ev)
            added += 1
        if added > 0:
            return added

    # Fallback: RWD TWT48U
    data2 = http_get_json(
        "https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json",
        timeout=25,
        referer="https://www.twse.com.tw/zh/announcement/ex-right/twt48u.html",
    )
    if data2 and str(data2.get("stat", "")).upper() == "OK" and isinstance(data2.get("data"), list):
        fields = data2.get("fields") or []
        i_date, i_code, i_div = 0, 1, 7
        for i, f in enumerate(fields):
            fs = str(f)
            if "除權除息日期" in fs or "日期" in fs:
                i_date = i
            elif "代號" in fs:
                i_code = i
            elif "現金股利" in fs:
                i_div = i
        for row in data2["data"]:
            if not isinstance(row, list) or len(row) <= max(i_date, i_code):
                continue
            code = str(row[i_code]).strip().upper()
            if not ETF_CODE_RE.match(code):
                continue
            ex = parse_roc_or_iso_date(row[i_date])
            if not ex:
                continue
            div_val = parse_float_safe(row[i_div]) if len(row) > i_div else None
            ev = {"ex": ex, "src": "TWSE_TWT48U"}
            if div_val is not None and div_val > 0:
                ev["div"] = div_val
            else:
                ev["pending"] = True
            merge_event(store, code, ev)
            added += 1
    return added


def fetch_tpex_prepost_upcoming(store: Dict[str, Dict[str, Dict[str, Any]]]) -> int:
    """Fetch upcoming TPEx (OTC / Bond ETF) ex-dividend announcements via TPEx OpenAPI."""
    data = http_get_json("https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost", timeout=25)
    if not isinstance(data, list):
        return 0
    added = 0
    for row in data:
        if not isinstance(row, dict):
            continue
        code = str(
            row.get("SecuritiesCompanyCode")
            or row.get("Code")
            or row.get("證券代號")
            or ""
        ).strip().upper()
        if not ETF_CODE_RE.match(code):
            continue
        ex = parse_roc_or_iso_date(
            row.get("ExdividendDate")
            or row.get("ExrightDate")
            or row.get("Date")
            or row.get("除權息日期")
        )
        if not ex:
            continue
        div_val = parse_float_safe(
            row.get("CashDividend")
            or row.get("CashDividendPerShare")
            or row.get("現金股利")
        )
        ev: Dict[str, Any] = {"ex": ex, "src": "TPEx_PREPOST"}
        if div_val is not None and div_val > 0:
            ev["div"] = div_val
        else:
            ev["pending"] = True
        merge_event(store, code, ev)
        added += 1
    return added


def fetch_twse_etf_div_year(year: int, store: Dict[str, Dict[str, Dict[str, Any]]]) -> int:
    """Dual-track TWSE listed ETF dividend fetcher: etfDiv -> TWT49U fallback."""
    url1 = (
        f"https://www.twse.com.tw/rwd/zh/ETF/etfDiv"
        f"?stkNo=&startDate={year}0101&endDate={year}1231&response=json"
    )
    data = http_get_json(
        url1,
        timeout=25,
        referer="https://www.twse.com.tw/zh/products/securities/etf/products/div.html",
    )
    added = 0
    if data and data.get("stat") == "OK" and isinstance(data.get("data"), list) and data["data"]:
        fields = data.get("fields") or []
        idx_code, idx_ex, idx_rec, idx_pay, idx_div, idx_std = 0, 2, 3, 4, 5, 6
        for i, f in enumerate(fields):
            fs = str(f)
            if "代號" in fs:
                idx_code = i
            elif "除息" in fs:
                idx_ex = i
            elif "基準日" in fs:
                idx_rec = i
            elif "發放日" in fs:
                idx_pay = i
            elif "金額" in fs:
                idx_div = i
            elif "標準" in fs:
                idx_std = i

        for row in data["data"]:
            if not isinstance(row, list) or len(row) <= idx_div:
                continue
            code = str(row[idx_code]).strip().upper()
            if not ETF_CODE_RE.match(code):
                continue
            ex = parse_roc_or_iso_date(row[idx_ex])
            if not ex:
                continue
            rec = parse_roc_or_iso_date(row[idx_rec]) if len(row) > idx_rec else ""
            pay = parse_roc_or_iso_date(row[idx_pay]) if len(row) > idx_pay else ""
            div_val = parse_float_safe(row[idx_div])
            comp = parse_composition_from_text(str(row[idx_std])) if len(row) > idx_std and row[idx_std] else {}
            ev: Dict[str, Any] = {"ex": ex, "pay": pay, "rec": rec, "div": div_val, "src": "TWSE"}
            ev.update(comp)
            merge_event(store, code, ev)
            added += 1
    # 同步抓取 TWSE TWT49U 補齊官方「除權息前收盤價 (prePrice)」與遺漏期別
    time.sleep(0.5)
    url2 = (
        f"https://www.twse.com.tw/rwd/zh/exRight/TWT49U"
        f"?startDate={year}0101&endDate={year}1231&response=json"
    )
    data2 = http_get_json(
        url2,
        timeout=25,
        referer="https://www.twse.com.tw/zh/announcement/ex-right/twt49u.html",
    )
    if data2 and data2.get("stat") == "OK" and isinstance(data2.get("data"), list):
        fields2 = data2.get("fields") or []
        i_date, i_code, i_pre, i_val = 0, 1, 3, 5
        for i, f in enumerate(fields2):
            fs = str(f)
            if "資料日期" in fs or "除權息日期" in fs:
                i_date = i
            elif "代號" in fs:
                i_code = i
            elif "前收盤" in fs or "除權息前" in fs:
                i_pre = i
            elif "權值+息值" in fs or "息值" in fs:
                i_val = i
        for row in data2["data"]:
            if not isinstance(row, list) or len(row) <= max(i_date, i_code, i_val):
                continue
            code = str(row[i_code]).strip().upper()
            if not ETF_CODE_RE.match(code):
                continue
            ex = parse_roc_or_iso_date(row[i_date])
            div_val = parse_float_safe(row[i_val])
            if not ex or div_val is None or div_val <= 0:
                continue
            ev2: Dict[str, Any] = {"ex": ex, "div": div_val, "src": "TWSE_TWT49U"}
            if len(row) > i_pre:
                pre_val = parse_float_safe(row[i_pre])
                if pre_val is not None and pre_val > 0:
                    ev2["prePrice"] = pre_val
            merge_event(store, code, ev2)
            added += 1
    return added


def fetch_tpex_exright_year(year: int, store: Dict[str, Dict[str, Dict[str, Any]]]) -> int:
    roc_y = year - 1911
    start_roc = f"{roc_y}/01/01"
    end_roc = f"{roc_y}/12/31"
    url = (
        "https://www.tpex.org.tw/web/stock/exright/dailyquo/exDailyQ_result.php"
        f"?l=zh-tw&d={urllib.parse.quote(start_roc)}&ed={urllib.parse.quote(end_roc)}&o=json"
    )
    data = http_get_json(url, timeout=25, referer="https://www.tpex.org.tw/")
    if not data:
        return 0
    rows = data.get("aaData") or (
        data.get("tables", [{}])[0].get("data")
        if isinstance(data.get("tables"), list) and data.get("tables")
        else []
    )
    added = 0
    for row in rows:
        if not isinstance(row, list) or len(row) < 8:
            continue
        ex = parse_roc_or_iso_date(row[0])
        code = str(row[1]).strip().upper()
        if not ex or not ETF_CODE_RE.match(code):
            continue
        div_val = parse_float_safe(row[6]) or parse_float_safe(row[7])
        if div_val is None or div_val <= 0:
            continue
        ev_tpex: Dict[str, Any] = {"ex": ex, "div": div_val, "src": "TPEx"}
        pre_tpex = parse_float_safe(row[3]) if len(row) > 3 else None
        if pre_tpex is not None and pre_tpex > 0:
            ev_tpex["prePrice"] = pre_tpex
        merge_event(store, code, ev_tpex)
        added += 1
    return added


def backfill_finmind_for_missing(
    all_codes: Set[str],
    store: Dict[str, Dict[str, Dict[str, Any]]],
    start_date: str,
    max_requests: int = 450,
) -> int:
    """Supplement all ETFs missing events or missing payDate via FinMind TaiwanStockDividend."""
    fm_token = os.environ.get("FINMIND_TOKEN", "").strip()
    targets: List[str] = []
    for code in sorted(all_codes):
        ev_map = store.get(code, {})
        has_pay = any(bool(ev.get("pay")) for ev in ev_map.values())
        if not ev_map or not has_pay:
            targets.append(code)

    added = 0
    done = 0
    rate_limited = False
    for code in targets[:max_requests]:
        url = (
            "https://api.finmindtrade.com/api/v4/data"
            f"?dataset=TaiwanStockDividend&data_id={urllib.parse.quote(code)}&start_date={start_date}"
        )
        if fm_token:
            url += f"&token={urllib.parse.quote(fm_token)}"
        data = http_get_json(url, timeout=15)
        done += 1
        if data is None:
            time.sleep(0.6)
            continue
        if data.get("status") == 402 or "limit" in str(data.get("msg", "")).lower():
            print(f"[WARN] FinMind rate limit reached after {done} requests; stopping FinMind supplement cleanly.")
            rate_limited = True
            break
        if isinstance(data.get("data"), list):
            for d in data["data"]:
                ex = parse_roc_or_iso_date(d.get("CashExDividendTradingDate") or d.get("date"))
                if not ex:
                    continue
                pay = parse_roc_or_iso_date(d.get("CashDividendPaymentDate"))
                c1 = parse_float_safe(d.get("CashEarningsDistribution")) or 0.0
                c2 = parse_float_safe(d.get("CashStatutorySurplus")) or 0.0
                div_val = round(c1 + c2, 6)
                if div_val <= 0:
                    continue
                merge_event(store, code, {"ex": ex, "pay": pay, "div": div_val, "src": "FinMind"})
                added += 1
        time.sleep(0.28)
    print(f"[INFO] FinMind supplement checked {done}/{len(targets)} missing/no-payDate ETFs -> {added} events merged (rate_limited={rate_limited}).")
    return added


def main() -> int:
    parser = argparse.ArgumentParser(description="Build/update full-history etf_div_calendar.json")
    parser.add_argument("--out", default="etf_div_calendar.json", help="Output JSON path")
    parser.add_argument("--scale", default="etf_scale_db.json", help="Path to etf_scale_db.json")
    parser.add_argument("--holdings", default="etf_holdings_db.json", help="Path to etf_holdings_db.json")
    parser.add_argument("--full-backfill", action="store_true", help="Force full 2020-present backfill")
    parser.add_argument("--start-year", type=int, default=2020, help="Earliest year for backfill")
    args = parser.parse_args()

    now_tw = dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))
    cur_year = now_tw.year

    all_codes = collect_etf_codes(args.scale, args.holdings)
    store = load_existing_calendar(args.out)
    is_first_run = len(store) < 20

    if args.full_backfill or is_first_run:
        years = list(range(args.start_year, cur_year + 2))
        fm_start = f"{args.start_year}-01-01"
        fm_budget = 450
        ann_pages = 160
        ann_details = 950
        print(f"[MODE] Full backfill ({years[0]}..{years[-1]}), existing={len(store)}, catalog={len(all_codes)}")
    else:
        years = [cur_year - 1, cur_year, cur_year + 1]
        fm_start = f"{cur_year - 1}-01-01"
        fm_budget = 180
        ann_pages = 35
        ann_details = 260
        print(f"[MODE] Incremental update ({years[0]}..{years[-1]}), existing={len(store)}, catalog={len(all_codes)}")

    # 1. Historical & current year TWSE + TPEx
    for y in years:
        twse_cnt = fetch_twse_etf_div_year(y, store)
        time.sleep(0.8)
        tpex_cnt = fetch_tpex_exright_year(y, store)
        time.sleep(0.8)
        print(f"  Year {y}: TWSE={twse_cnt}, TPEx={tpex_cnt}")

    # 2. Upcoming ex-dividend announcements (TWT48U_ALL + TPEx prepost)
    up_twse = fetch_twse_twt48u_upcoming(store)
    up_tpex = fetch_tpex_prepost_upcoming(store)
    print(f"[INFO] Upcoming ex-dividend announcements: TWSE(TWT48U)={up_twse}, TPEx(prepost)={up_tpex}")

    # 3. TWSE ETF e添富 收益分配重大消息 (4-item composition % + upcoming ex/pay/div)
    fetch_twse_etf_announcements_composition(store, max_pages=ann_pages, max_details=ann_details)

    # 4. FinMind supplement for ETFs still missing events or payDate
    backfill_finmind_for_missing(all_codes, store, fm_start, max_requests=fm_budget)

    items_out: Dict[str, Dict[str, Any]] = {}
    total_events = 0
    comp_etfs = 0
    for code in sorted(store.keys()):
        evs = sorted(store[code].values(), key=lambda x: x.get("ex", ""), reverse=True)
        if not evs:
            continue
        if any(any(ev.get(k) is not None for k in ("c54", "cap", "eq", "int")) for ev in evs):
            comp_etfs += 1
        items_out[code] = {"events": evs}
        total_events += len(evs)

    output = {
        "updatedAt": now_tw.strftime("%Y-%m-%d %H:%M"),
        "source": "TWSE+TWT48U+ETFortune+TPEx+FinMind",
        "totalEtfs": len(items_out),
        "totalEvents": total_events,
        "compEtfs": comp_etfs,
        "items": items_out,
    }

    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, separators=(",", ":"))

    size_kb = os.path.getsize(args.out) / 1024.0
    print(f"[OK] Saved {args.out}: {len(items_out)} ETFs, {total_events} events, {comp_etfs} ETFs with composition ({size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())