#!/usr/bin/env python3
"""
update_etf_div_calendar.py — FlowSystem SYS_07 全市場 ETF 精準配息日曆與組成資料庫建置腳本 (v2)

功能：
1. 從 etf_scale_db.json 與 etf_holdings_db.json 收集全市場台股 ETF 代號（上市＋上櫃／債券）。
2. 增量合併既有 etf_div_calendar.json（保留全部既有歷史與既有配息組成欄位，不覆蓋遺失）。
3. 抓取精準除息交易日 (ex)、收益分配發放日 (pay) 與每單位配息金額 (div)：
   - 上市 ETF（雙軌）：
     (a) 證交所 ETF 收益分配表 (twse.com.tw/rwd/zh/ETF/etfDiv，含完整 Referer/Origin 標頭)
     (b) 若 etfDiv 回傳空值，自動退回證交所除權息計算結果表 (twse.com.tw/rwd/zh/exRight/TWT49U)
   - 上櫃／債券 ETF：櫃買中心除權息結果表 (tpex.org.tw)
   - 全市場補齊：FinMind TaiwanStockDividend 補齊所有尚未取得發放日或未收錄之上市／上櫃／債券 ETF
     （全量回補上限提高至 450 檔，確保 380+ 檔全覆蓋不截斷）。
4. 針對 2023-11 後之配息紀錄，嘗試解析證交所公告之收益分配組成百分比
   （c54 股利或盈餘所得%、cap 已實現資本利得%、eq 收益平準金%、int 利息/海外所得%）。
5. 產出輕量靜態 etf_div_calendar.json，供 SYS_07 Page 9「ETF 配息日曆」開啟即 0 秒顯示全市場精準日期。

使用方式：
  python update_etf_div_calendar.py
  python update_etf_div_calendar.py --full-backfill
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import ssl
import sys
import time
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Set

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ETF_CODE_RE = re.compile(r"^00[0-9A-Z]{2,6}$")
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)


def http_get_json(url: str, timeout: int = 25, referer: str = "") -> Optional[Any]:
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
        "X-Requested-With": "XMLHttpRequest",
    }
    if referer:
        headers["Referer"] = referer
        parsed = urllib.parse.urlparse(referer)
        headers["Origin"] = f"{parsed.scheme}://{parsed.netloc}"

    req = urllib.request.Request(url, headers=headers)
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw)
    except Exception as exc:
        print(f"[WARN] GET JSON failed ({url[:95]}...): {exc}")
        return None


def parse_roc_or_iso_date(raw: Any) -> str:
    s = str(raw or "").strip()
    if not s:
        return ""
    m = re.match(r"^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    m = re.match(r"^(\d{4})(\d{2})(\d{2})$", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    m = re.match(r"^(\d{2,3})\s*[年\/\-\.]\s*(\d{1,2})\s*[月\/\-\.]\s*(\d{1,2})\s*日?$", s)
    if m:
        return f"{int(m.group(1)) + 1911:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return ""


def parse_float_safe(raw: Any) -> Optional[float]:
    if raw is None:
        return None
    s = str(raw).strip().replace(",", "").replace("%", "")
    if not s or s in ("-", "--", "N/A", "不適用", "無"):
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
    if ev.get("div") is not None and float(ev["div"]) > 0:
        merged["div"] = round(float(ev["div"]), 6)
    for ck in ("c54", "cap", "eq", "int"):
        if ev.get(ck) is not None:
            merged[ck] = round(float(ev[ck]), 2)
    if ev.get("src"):
        merged["src"] = ev["src"]
    bucket[ex] = merged


def parse_composition_from_text(text: str) -> Dict[str, float]:
    if not text:
        return {}
    clean = re.sub(r"<[^>]+>", " ", text)
    clean = re.sub(r"\s+", " ", clean)
    res: Dict[str, float] = {}

    patterns = {
        "c54": [
            r"(?:股利或盈餘所得|國內股利所得|54C)[^0-9%]{0,28}(\d+(?:\.\d+)?)\s*%",
            r"股利所得占比[^0-9%]{0,16}(\d+(?:\.\d+)?)\s*%",
        ],
        "cap": [
            r"(?:已實現資本利得|資本損益平準金|財產交易所得|76)[^0-9%]{0,28}(\d+(?:\.\d+)?)\s*%",
        ],
        "eq": [
            r"(?:收益平準金)[^0-9%]{0,28}(\d+(?:\.\d+)?)\s*%",
        ],
        "int": [
            r"(?:利息所得|海外利息所得|境外利息|5A)[^0-9%]{0,28}(\d+(?:\.\d+)?)\s*%",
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


def fetch_twse_etf_div_year(year: int, store: Dict[str, Dict[str, Dict[str, Any]]]) -> int:
    """Dual-track TWSE listed ETF dividend fetcher: etfDiv -> TWT49U fallback."""
    # Track 1: TWSE Official ETF Dividend Table (includes exDate + recordDate + payDate + div)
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
        if added > 0:
            return added

    # Track 2 Fallback: TWSE TWT49U Ex-Right/Ex-Dividend Result Table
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
        i_date, i_code, i_val = 0, 1, 5
        for i, f in enumerate(fields2):
            fs = str(f)
            if "資料日期" in fs or "除權息日期" in fs:
                i_date = i
            elif "代號" in fs:
                i_code = i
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
            merge_event(store, code, {"ex": ex, "div": div_val, "src": "TWSE_TWT49U"})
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
        merge_event(store, code, {"ex": ex, "div": div_val, "src": "TPEx"})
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
        print(f"[MODE] Full backfill ({years[0]}..{years[-1]}), existing={len(store)}, catalog={len(all_codes)}")
    else:
        years = [cur_year - 1, cur_year, cur_year + 1]
        fm_start = f"{cur_year - 1}-01-01"
        fm_budget = 180
        print(f"[MODE] Incremental update ({years[0]}..{years[-1]}), existing={len(store)}, catalog={len(all_codes)}")

    for y in years:
        twse_cnt = fetch_twse_etf_div_year(y, store)
        time.sleep(0.8)
        tpex_cnt = fetch_tpex_exright_year(y, store)
        time.sleep(0.8)
        print(f"  Year {y}: TWSE={twse_cnt}, TPEx={tpex_cnt}")

    backfill_finmind_for_missing(all_codes, store, fm_start, max_requests=fm_budget)

    items_out: Dict[str, Dict[str, Any]] = {}
    total_events = 0
    for code in sorted(store.keys()):
        evs = sorted(store[code].values(), key=lambda x: x.get("ex", ""), reverse=True)
        if not evs:
            continue
        items_out[code] = {"events": evs}
        total_events += len(evs)

    output = {
        "updatedAt": now_tw.strftime("%Y-%m-%d %H:%M"),
        "source": "TWSE+TPEx+FinMind",
        "totalEtfs": len(items_out),
        "totalEvents": total_events,
        "items": items_out,
    }

    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, separators=(",", ":"))

    size_kb = os.path.getsize(args.out) / 1024.0
    print(f"[OK] Saved {args.out}: {len(items_out)} ETFs, {total_events} events ({size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())