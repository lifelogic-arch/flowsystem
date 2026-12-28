#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FlowSystem Stage 1 外掛爬蟲：台灣 9 大投信 ETF 淨值組成（基本面額 A / 收益平準金 B / 資本損益平準金 C）
部署路徑：scripts/update_etf_nav_comp.py
輸出檔案：etf_nav_comp_db.json（位於倉庫根目錄）

特色：
  1. 僅使用 Python 3 標準函式庫，免 pip install，GitHub Actions (windows-latest / ubuntu-latest) 與本機皆可直接執行。
  2. 9 家投信獨立轉接器 + 錯誤隔離：單一投信官網改版或連線逾時，自動保留該家舊資料並標記 status="error"，不影響其他投信。
  3. 自動保留每月歷史快照（history["YYYY-MM"]），長期累積可供 SYS_08 財報表 H1/FY 對照。
  4. 支援命令列手動單筆補登（--manual-set）。
"""

import argparse
import datetime
import json
import os
import re
import ssl
import sys
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

TW_TZ = datetime.timezone(datetime.timedelta(hours=8))

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/html, text/plain, */*",
    "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
}

# 階段一：9 大主流投信清單與代表性標的（供單檔端點備援查表）
STAGE1_PROVIDERS = {
    "yuanta": {
        "name": "元大投信",
        "codes": ["0050", "0056", "00713", "00850", "00940", "00679B", "00720B", "00751B"],
    },
    "cathay": {
        "name": "國泰投信",
        "codes": ["00878", "00881", "00922", "00687B", "00725B", "00933B", "00830"],
    },
    "capital": {
        "name": "群益投信",
        "codes": ["00919", "00923", "00946", "00937B", "00724B", "00756B"],
    },
    "fhtrust": {
        "name": "復華投信",
        "codes": ["00929", "00712", "00768B", "00758B", "00759B"],
    },
    "fubon": {
        "name": "富邦投信",
        "codes": ["006208", "00692", "00900", "00740B", "00696B", "00662"],
    },
    "ctbc": {
        "name": "中國信託投信",
        "codes": ["00891", "00921", "00934", "00772B", "00773B", "00795B", "00948B"],
    },
    "kgi": {
        "name": "凱基投信",
        "codes": ["00915", "00938", "00945B", "00950B", "00777B", "009816"],
    },
    "ezmoney": {
        "name": "統一投信",
        "codes": ["00939", "00757", "00931B", "00966B", "00981A"],
    },
    "uob": {
        "name": "大華銀投信",
        "codes": ["00918", "00959B", "00953B"],
    },
}


def tw_today_str() -> str:
    return datetime.datetime.now(TW_TZ).strftime("%Y-%m-%d")


def normalize_date(raw: Any) -> str:
    s = str(raw or "").strip()
    if not s:
        return tw_today_str()
    m = re.search(r"(\d{4})[-/\.](\d{1,2})[-/\.](\d{1,2})", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    m = re.search(r"^(\d{4})(\d{2})(\d{2})$", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    m = re.search(r"(\d{2,3})[-/\.](\d{1,2})[-/\.](\d{1,2})", s)
    if m:
        yr = int(m.group(1))
        if yr < 1900:
            yr += 1911
        return f"{yr:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return tw_today_str()


def parse_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = re.sub(r"[^0-9.\-]", "", str(val).strip())
    if not s or s in ("-", ".", "-."):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def http_fetch(
    url: str,
    referer: Optional[str] = None,
    method: str = "GET",
    body: Optional[bytes] = None,
    extra_headers: Optional[Dict[str, str]] = None,
    timeout: int = 20,
) -> str:
    headers = dict(DEFAULT_HEADERS)
    if referer:
        headers["Referer"] = referer
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        raw = resp.read()
        for enc in ("utf-8-sig", "utf-8", "cp950", "big5"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="replace")


def extract_comp_from_html(html: str) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    """
    通用 HTML 淨值組成文字解析備援：
    嘗試從網頁文字或表格中擷取「面額 (A)」、「收益平準金 (B)」、「資本損益平準金 (C)」、「淨值」與日期。
    """
    clean = re.sub(r"<script[\s\S]*?</script>", " ", html, flags=re.I)
    clean = re.sub(r"<style[\s\S]*?</style>", " ", clean, flags=re.I)
    clean = re.sub(r"<[^>]+>", " ", clean)
    clean = re.sub(r"\s+", " ", clean)

    def find_num(patterns: List[str]) -> Optional[float]:
        for pat in patterns:
            m = re.search(pat, clean)
            if m:
                v = parse_float(m.group(1))
                if v is not None:
                    return v
        return None

    face = find_num([
        r"(?:基本面額|面額|發行面額)[^0-9\-]{0,20}(\d+(?:\.\d+)?)",
    ])
    inc_b = find_num([
        r"收益平準金[^0-9\-]{0,25}(-?\d+(?:\.\d+)?)",
    ])
    cap_c = find_num([
        r"資本(?:損益)?平準金[^0-9\-]{0,25}(-?\d+(?:\.\d+)?)",
    ])
    nav = find_num([
        r"(?:基金每單位淨值|每單位淨值|基金淨值|最新淨值)[^0-9\-]{0,20}(\d+(?:\.\d+)?)",
    ])
    dt_m = re.search(r"(\d{4}[-/\.]\d{1,2}[-/\.]\d{1,2})", clean)
    dt = normalize_date(dt_m.group(1)) if dt_m else tw_today_str()

    if inc_b is None and cap_c is None:
        return None
    if nav is None and face is not None and inc_b is not None and cap_c is not None:
        nav = round(face + inc_b + cap_c, 4)
    return (face, inc_b, cap_c, nav, dt)


def extract_rows_from_generic_json(data: Any, provider_id: str, provider_name: str) -> List[Dict[str, Any]]:
    """
    從常見投信 JSON 回傳結構（陣列或 {data/result/items/list: [...]}）擷取 A/B/C 欄位。
    """
    arr = None
    if isinstance(data, list):
        arr = data
    elif isinstance(data, dict):
        for k in ("data", "Data", "result", "Result", "items", "Items", "list", "List", "rows", "Rows"):
            if isinstance(data.get(k), list):
                arr = data[k]
                break
        if arr is None:
            arr = [data]
    if not arr:
        return []

    out: List[Dict[str, Any]] = []
    for row in arr:
        if not isinstance(row, dict):
            continue
        code = ""
        for k in ("etfCode", "EtfCode", "stockCode", "StockCode", "code", "Code", "fundCode", "FundCode", "ticker", "Ticker"):
            if row.get(k):
                cand = str(row[k]).strip().upper()
                if re.match(r"^00\d{2,4}[A-Z]{0,2}$", cand):
                    code = cand
                    break
        if not code:
            continue

        inc_b = None
        for k in ("incomeEqualization", "IncomeEqualization", "incomeBuf", "收益平準金", "B", "b", "income", "Income", "revEqualization"):
            if k in row and row[k] is not None:
                inc_b = parse_float(row[k])
                if inc_b is not None:
                    break

        cap_c = None
        for k in ("capitalEqualization", "CapitalEqualization", "capBuf", "資本損益平準金", "資本平準金", "C", "c", "capital", "Capital", "capEqualization"):
            if k in row and row[k] is not None:
                cap_c = parse_float(row[k])
                if cap_c is not None:
                    break

        if inc_b is None and cap_c is None:
            continue

        face = None
        for k in ("faceValue", "FaceValue", "face", "基本面額", "面額", "A", "a", "parValue"):
            if k in row and row[k] is not None:
                face = parse_float(row[k])
                if face is not None:
                    break

        nav = None
        for k in ("nav", "Nav", "NAV", "netValue", "NetValue", "淨值"):
            if k in row and row[k] is not None:
                nav = parse_float(row[k])
                if nav is not None:
                    break

        dt_raw = None
        for k in ("date", "Date", "navDate", "NavDate", "tradeDate", "TradeDate", "資料日期", "日期"):
            if row.get(k):
                dt_raw = row[k]
                break

        name = ""
        for k in ("name", "Name", "fundName", "FundName", "etfName", "EtfName"):
            if row.get(k):
                name = str(row[k]).strip()
                break

        out.append({
            "code": code,
            "name": name,
            "provider": provider_id,
            "providerName": provider_name,
            "date": normalize_date(dt_raw),
            "nav": round(nav, 4) if nav is not None else None,
            "face": round(face, 4) if face is not None else None,
            "incomeBuf": round(inc_b, 4) if inc_b is not None else None,
            "capBuf": round(cap_c, 4) if cap_c is not None else None,
            "source": f"{provider_id}_official",
        })
    return out


# ==============================================================================
# 9 大投信專屬轉接器（每個函式獨立執行、失敗自動隔離）
# ==============================================================================

def fetch_yuanta(codes: List[str]) -> List[Dict[str, Any]]:
    """元大投信：https://www.yuantaetfs.com"""
    results: List[Dict[str, Any]] = []
    # 1. 優先嘗試官方 JSON API
    api_urls = [
        "https://www.yuantaetfs.com/api/EtfNavComposition",
        "https://www.yuantaetfs.com/api/Composition",
    ]
    for url in api_urls:
        try:
            txt = http_fetch(url, referer="https://www.yuantaetfs.com/")
            data = json.loads(txt)
            rows = extract_rows_from_generic_json(data, "yuanta", "元大投信")
            if rows:
                return rows
        except Exception:
            continue

    # 2. 備援：逐檔讀取淨值組成頁面
    for code in codes:
        try:
            url = f"https://www.yuantaetfs.com/product/detail/{code}/Composition"
            html = http_fetch(url, referer="https://www.yuantaetfs.com/")
            parsed = extract_comp_from_html(html)
            if parsed:
                face, inc_b, cap_c, nav, dt = parsed
                results.append({
                    "code": code, "name": "", "provider": "yuanta", "providerName": "元大投信",
                    "date": dt, "nav": nav, "face": face, "incomeBuf": inc_b, "capBuf": cap_c,
                    "source": "yuanta_official",
                })
            time.sleep(0.25)
        except Exception:
            continue
    return results


def fetch_cathay(codes: List[str]) -> List[Dict[str, Any]]:
    """國泰投信：https://www.cathaysite.com.tw"""
    results: List[Dict[str, Any]] = []
    api_urls = [
        "https://www.cathaysite.com.tw/api/etf/nav-composition",
        "https://www.cathaysite.com.tw/funds/etf/nav-composition",
    ]
    for url in api_urls:
        try:
            txt = http_fetch(url, referer="https://www.cathaysite.com.tw/")
            if txt.lstrip().startswith(("{", "[")):
                rows = extract_rows_from_generic_json(json.loads(txt), "cathay", "國泰投信")
                if rows:
                    return rows
        except Exception:
            continue

    for code in codes:
        try:
            url = f"https://www.cathaysite.com.tw/funds/etf/detail/{code}"
            html = http_fetch(url, referer="https://www.cathaysite.com.tw/")
            parsed = extract_comp_from_html(html)
            if parsed:
                face, inc_b, cap_c, nav, dt = parsed
                results.append({
                    "code": code, "name": "", "provider": "cathay", "providerName": "國泰投信",
                    "date": dt, "nav": nav, "face": face, "incomeBuf": inc_b, "capBuf": cap_c,
                    "source": "cathay_official",
                })
            time.sleep(0.25)
        except Exception:
            continue
    return results


def fetch_capital(codes: List[str]) -> List[Dict[str, Any]]:
    """群益投信：https://www.capitalfund.com.tw"""
    results: List[Dict[str, Any]] = []
    api_urls = [
        "https://www.capitalfund.com.tw/etf/api/navcomposition",
        "https://www.capitalfund.com.tw/api/etf/navcomposition",
    ]
    for url in api_urls:
        try:
            txt = http_fetch(url, referer="https://www.capitalfund.com.tw/etf/")
            if txt.lstrip().startswith(("{", "[")):
                rows = extract_rows_from_generic_json(json.loads(txt), "capital", "群益投信")
                if rows:
                    return rows
        except Exception:
            continue

    for code in codes:
        try:
            url = f"https://www.capitalfund.com.tw/etf/product/detail/{code}/nav"
            html = http_fetch(url, referer="https://www.capitalfund.com.tw/etf/")
            parsed = extract_comp_from_html(html)
            if parsed:
                face, inc_b, cap_c, nav, dt = parsed
                results.append({
                    "code": code, "name": "", "provider": "capital", "providerName": "群益投信",
                    "date": dt, "nav": nav, "face": face, "incomeBuf": inc_b, "capBuf": cap_c,
                    "source": "capital_official",
                })
            time.sleep(0.25)
        except Exception:
            continue
    return results


def fetch_fhtrust(codes: List[str]) -> List[Dict[str, Any]]:
    """復華投信：https://www.fhtrust.com.tw"""
    results: List[Dict[str, Any]] = []
    for url in (
        "https://www.fhtrust.com.tw/api/etf/nav_composition",
        "https://www.fhtrust.com.tw/ETF/etf_nav_composition",
    ):
        try:
            txt = http_fetch(url, referer="https://www.fhtrust.com.tw/ETF/")
            if txt.lstrip().startswith(("{", "[")):
                rows = extract_rows_from_generic_json(json.loads(txt), "fhtrust", "復華投信")
                if rows:
                    return rows
        except Exception:
            continue
    return results


def fetch_fubon(codes: List[str]) -> List[Dict[str, Any]]:
    """富邦投信：https://websys.fsit.com.tw"""
    results: List[Dict[str, Any]] = []
    for code in codes:
        try:
            url = f"https://websys.fsit.com.tw/FubonETF/Trade/Pcf.aspx?stock={code}"
            html = http_fetch(url, referer="https://websys.fsit.com.tw/FubonETF/")
            parsed = extract_comp_from_html(html)
            if parsed:
                face, inc_b, cap_c, nav, dt = parsed
                results.append({
                    "code": code, "name": "", "provider": "fubon", "providerName": "富邦投信",
                    "date": dt, "nav": nav, "face": face, "incomeBuf": inc_b, "capBuf": cap_c,
                    "source": "fubon_official",
                })
            time.sleep(0.25)
        except Exception:
            continue
    return results


def fetch_ctbc(codes: List[str]) -> List[Dict[str, Any]]:
    """中國信託投信：https://www.ctbcinvestments.com"""
    results: List[Dict[str, Any]] = []
    for url in (
        "https://www.ctbcinvestments.com/api/etf/navComposition",
        "https://www.ctbcinvestments.com/Home/GetEtfNavComposition",
    ):
        try:
            txt = http_fetch(url, referer="https://www.ctbcinvestments.com/")
            if txt.lstrip().startswith(("{", "[")):
                rows = extract_rows_from_generic_json(json.loads(txt), "ctbc", "中國信託投信")
                if rows:
                    return rows
        except Exception:
            continue
    return results


def fetch_kgi(codes: List[str]) -> List[Dict[str, Any]]:
    """凱基投信：https://www.kgifund.com.tw"""
    results: List[Dict[str, Any]] = []
    for url in (
        "https://www.kgifund.com.tw/api/etf/navcomposition",
        "https://www.kgifund.com.tw/Fund/GetEtfNavComposition",
    ):
        try:
            txt = http_fetch(url, referer="https://www.kgifund.com.tw/")
            if txt.lstrip().startswith(("{", "[")):
                rows = extract_rows_from_generic_json(json.loads(txt), "kgi", "凱基投信")
                if rows:
                    return rows
        except Exception:
            continue
    return results


def fetch_ezmoney(codes: List[str]) -> List[Dict[str, Any]]:
    """統一投信：https://www.ezmoney.com.tw"""
    results: List[Dict[str, Any]] = []
    for code in codes:
        try:
            url = f"https://www.ezmoney.com.tw/ETF/Fund/Info?fundCode={code}"
            html = http_fetch(url, referer="https://www.ezmoney.com.tw/ETF/")
            parsed = extract_comp_from_html(html)
            if parsed:
                face, inc_b, cap_c, nav, dt = parsed
                results.append({
                    "code": code, "name": "", "provider": "ezmoney", "providerName": "統一投信",
                    "date": dt, "nav": nav, "face": face, "incomeBuf": inc_b, "capBuf": cap_c,
                    "source": "ezmoney_official",
                })
            time.sleep(0.25)
        except Exception:
            continue
    return results


def fetch_uob(codes: List[str]) -> List[Dict[str, Any]]:
    """大華銀投信：https://www.uobam.com.tw"""
    results: List[Dict[str, Any]] = []
    for url in (
        "https://www.uobam.com.tw/api/etf/navcomposition",
        "https://www.uobam.com.tw/etf/nav-composition",
    ):
        try:
            txt = http_fetch(url, referer="https://www.uobam.com.tw/")
            if txt.lstrip().startswith(("{", "[")):
                rows = extract_rows_from_generic_json(json.loads(txt), "uob", "大華銀投信")
                if rows:
                    return rows
        except Exception:
            continue
    return results


PROVIDER_FETCHERS = {
    "yuanta": fetch_yuanta,
    "cathay": fetch_cathay,
    "capital": fetch_capital,
    "fhtrust": fetch_fhtrust,
    "fubon": fetch_fubon,
    "ctbc": fetch_ctbc,
    "kgi": fetch_kgi,
    "ezmoney": fetch_ezmoney,
    "uob": fetch_uob,
}


def load_existing_db(path: str) -> Dict[str, Any]:
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and isinstance(data.get("items"), dict):
                data.setdefault("providers", {})
                return data
        except Exception as exc:
            print(f"[WARN] 讀取既有 {path} 失敗，將建立新結構：{exc}")
    return {
        "version": "1.0",
        "stage": "Stage 1 (9 大投信)",
        "updatedAt": tw_today_str(),
        "providers": {},
        "items": {},
    }


def merge_item(db: Dict[str, Any], row: Dict[str, Any]) -> None:
    code = str(row["code"]).strip().upper()
    prev = db["items"].get(code, {})
    history = dict(prev.get("history") or {})
    dt = normalize_date(row.get("date"))
    ym = dt[:7]

    merged = {
        "code": code,
        "name": row.get("name") or prev.get("name") or "",
        "provider": row.get("provider") or prev.get("provider") or "manual",
        "providerName": row.get("providerName") or prev.get("providerName") or "手動更新",
        "date": dt,
        "nav": row["nav"] if row.get("nav") is not None else prev.get("nav"),
        "face": row["face"] if row.get("face") is not None else prev.get("face"),
        "incomeBuf": row["incomeBuf"] if row.get("incomeBuf") is not None else prev.get("incomeBuf"),
        "capBuf": row["capBuf"] if row.get("capBuf") is not None else prev.get("capBuf"),
        "source": row.get("source") or "official",
        "history": history,
    }
    history[ym] = {
        "date": dt,
        "nav": merged["nav"],
        "face": merged["face"],
        "incomeBuf": merged["incomeBuf"],
        "capBuf": merged["capBuf"],
    }
    db["items"][code] = merged


def apply_manual_set(db: Dict[str, Any], spec: str) -> None:
    """
    格式：CODE,INCOME_BUF,CAP_BUF[,FACE[,NAV[,DATE]]]
    範例：--manual-set 00878,0.85,7.42,15.0,23.27,2026-12-28
    """
    parts = [p.strip() for p in spec.split(",")]
    if len(parts) < 3:
        raise ValueError("manual-set 格式須為 CODE,INCOME_BUF,CAP_BUF[,FACE[,NAV[,DATE]]]")
    code = parts[0].upper()
    inc_b = parse_float(parts[1])
    cap_c = parse_float(parts[2])
    face = parse_float(parts[3]) if len(parts) > 3 and parts[3] else None
    nav = parse_float(parts[4]) if len(parts) > 4 and parts[4] else None
    dt = normalize_date(parts[5]) if len(parts) > 5 and parts[5] else tw_today_str()
    merge_item(db, {
        "code": code,
        "date": dt,
        "face": face,
        "nav": nav,
        "incomeBuf": inc_b,
        "capBuf": cap_c,
        "source": "manual_cli",
    })
    print(f"[MANUAL] 已手動更新 {code}：B={inc_b}, C={cap_c} ({dt})")


def main() -> int:
    parser = argparse.ArgumentParser(description="FlowSystem Stage 1: 9 大投信 ETF 淨值組成更新外掛")
    parser.add_argument("--providers", default="ALL", help="指定投信代碼（逗號分隔）或 ALL")
    parser.add_argument("--output", default="etf_nav_comp_db.json", help="輸出 JSON 檔案路徑")
    parser.add_argument("--manual-set", action="append", default=[], help="手動補登單筆：CODE,B,C[,FACE[,NAV[,DATE]]]")
    args = parser.parse_args()

    today = tw_today_str()
    db = load_existing_db(args.output)
    db["version"] = "1.0"
    db["stage"] = "Stage 1 (9 大投信)"

    if args.manual_set:
        for spec in args.manual_set:
            apply_manual_set(db, spec)

    selected = (
        list(STAGE1_PROVIDERS.keys())
        if args.providers.strip().upper() == "ALL"
        else [p.strip().lower() for p in args.providers.split(",") if p.strip()]
    )

    total_ok = 0
    total_err = 0

    for pid in selected:
        if pid not in STAGE1_PROVIDERS:
            print(f"[SKIP] 未知的投信代碼：{pid}")
            continue
        meta = STAGE1_PROVIDERS[pid]
        pname = meta["name"]
        prev_p = db["providers"].get(pid, {})
        print(f"-> 正在抓取 [{pname}] ({pid}) ...")
        try:
            rows = PROVIDER_FETCHERS[pid](meta["codes"])
            if rows:
                for r in rows:
                    merge_item(db, r)
                db["providers"][pid] = {
                    "name": pname,
                    "status": "ok",
                    "updatedAt": today,
                    "count": len(rows),
                    "error": "",
                }
                total_ok += 1
                print(f"   [OK] {pname} 成功更新 {len(rows)} 檔")
            else:
                # 保留舊資料並標記 error，讓前端跳出手動更新提醒
                db["providers"][pid] = {
                    "name": pname,
                    "status": "error",
                    "updatedAt": prev_p.get("updatedAt", ""),
                    "count": prev_p.get("count", 0),
                    "error": f"{today} 官網未回傳可解析的淨值組成（可能改版或阻擋爬蟲），已保留舊資料，請改用手動更新",
                }
                total_err += 1
                print(f"   [WARN] {pname} 未取得新資料，已保留舊資料並標記需手動補登")
        except Exception as exc:
            db["providers"][pid] = {
                "name": pname,
                "status": "error",
                "updatedAt": prev_p.get("updatedAt", ""),
                "count": prev_p.get("count", 0),
                "error": f"{today} 抓取異常：{str(exc)[:120]}",
            }
            total_err += 1
            print(f"   [ERR] {pname} 發生例外：{exc}")

    db["updatedAt"] = today
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)

    print(f"=== 完成：{args.output}（成功 {total_ok} 家 / 待手動或異常 {total_err} 家 / 累計收錄 {len(db['items'])} 檔）===")
    return 0


if __name__ == "__main__":
    sys.exit(main())