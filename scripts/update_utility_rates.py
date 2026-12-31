#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
update_utility_rates.py — FlowSystem 台灣公用事業費率（水／電／瓦斯）定期自動更新與改版異動偵測腳本

設計原則：
1. 自動寫入層（數值型牌價）：
   - 經濟部能源署全台 22 縣市家用桶裝瓦斯 20kg 月均價（https://www2.moeaea.gov.tw/oil111/LPG/CountyCityAvg/load）
     防呆範圍：400 <= price <= 1500 元/桶，且有效縣市須 >= 18。
   - 台灣中油天然氣民生參考牌價（https://www.cpc.com.tw/CP/43）
     防呆範圍：5.0 <= price <= 30.0 元/度。
   - 若單一來源逾時、維護中或格式不符，嚴格無損保留舊值，絕不覆蓋空值或異常值。
2. 異動偵測警示層（法規與級距型費率）：
   - 台電電價表頁（https://www.taipower.com.tw/2289/2290/46940/）：
     擷取簡要電價表／詳細電價表 PDF 網址與 Content-Length/ETag 計算 SHA-256 指紋。
   - 台灣自來水公司與臺北自來水事業處水價頁：
     僅於非維護頁面且成功擷取水價內容時計算內容指紋。
   - 首次建立基線指紋時寫入 sourceFingerprint 並維持 status="ok"；
     若後續比對發現官方指紋變動，不強行覆寫累進級距，改將 changeAlerts 標記為 "review_needed"
     並記錄異動摘要，供站長健康診斷儀表板與 GitHub Actions 告警。

使用方式：
  python scripts/update_utility_rates.py
  python scripts/update_utility_rates.py --dry-run
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import html as hlib
import json
import re
import ssl
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TW_TZ = dt.timezone(dt.timedelta(hours=8))
ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT_DIR / "utility_rates_db.json"

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
SSL_CTX = ssl._create_unverified_context()

TAIPOWER_URL = "https://www.taipower.com.tw/2289/2290/46940/"
TWC_URL = "https://www.water.gov.tw/ch/Subject/Detail/719?nodeId=723"
TWD_URL = "https://www.water.gov.taipei/Content_List.aspx?n=CBD6B94B49B4D624"
CPC_NG_URL = "https://www.cpc.com.tw/CP/43"
MOEAEA_LPG_PAGE = "https://www2.moeaea.gov.tw/oil111/LPG/CountyCityAvg"
MOEAEA_LPG_API = "https://www2.moeaea.gov.tw/oil111/LPG/CountyCityAvg/load"

LPG_MIN, LPG_MAX = 400.0, 1500.0
NG_MIN, NG_MAX = 5.0, 30.0


def now_tw_iso() -> str:
    return dt.datetime.now(TW_TZ).replace(microsecond=0).isoformat()


def sha256_short(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()[:24]


def http_get_text(url: str, timeout: int = 18, referer: str = "") -> Optional[str]:
    headers = {"User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.7"}
    if referer:
        headers["Referer"] = referer
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except Exception as exc:
        print(f"  [WARN] GET {url} failed: {exc}")
        return None


def http_head_meta(url: str, timeout: int = 12) -> Dict[str, str]:
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
            return {
                "contentLength": str(resp.headers.get("Content-Length") or ""),
                "etag": str(resp.headers.get("ETag") or "").strip('"'),
                "lastModified": str(resp.headers.get("Last-Modified") or ""),
            }
    except Exception:
        return {}


def strip_html_text(raw_html: str) -> str:
    s = re.sub(r"<script[^>]*>.*?</script>|<style[^>]*>.*?</style>", " ", raw_html, flags=re.S | re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    s = hlib.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


# ==================== 1. 經濟部能源署 22 縣市 20kg 桶裝瓦斯均價 ====================

def fetch_moeaea_lpg() -> Optional[Dict[str, Any]]:
    body = urllib.parse.urlencode({"unit": "month", "oil": "05", "start": "lastone"}).encode("utf-8")
    req = urllib.request.Request(
        MOEAEA_LPG_API,
        data=body,
        headers={
            "User-Agent": UA,
            "Referer": MOEAEA_LPG_PAGE,
            "X-Requested-With": "XMLHttpRequest",
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20, context=SSL_CTX) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
    except Exception as exc:
        print(f"  [WARN] MOEAEA LPG API failed: {exc}")
        return None

    if str(payload.get("res") or "") != "01":
        print(f"  [WARN] MOEAEA LPG unexpected res={payload.get('res')} msg={payload.get('msg')}")
        return None

    data_node = payload.get("data") or {}
    arr = data_node.get("dataarray") or []
    if not isinstance(arr, list) or not arr:
        print("  [WARN] MOEAEA LPG returned empty dataarray")
        return None

    counties: Dict[str, int] = {}
    for row in arr:
        if not isinstance(row, dict):
            continue
        city = str(row.get("City") or "").strip()
        if not city:
            continue
        # 本島優先 Aavg，離島（澎湖/金門/連江）取 Bavg，備援 Cavg
        val = None
        for key in ("Aavg", "Bavg", "Cavg"):
            raw_v = row.get(key)
            if isinstance(raw_v, (int, float)) and LPG_MIN <= float(raw_v) <= LPG_MAX:
                val = int(round(float(raw_v)))
                break
        if val is not None:
            counties[city] = val

    if len(counties) < 18:
        print(f"  [WARN] MOEAEA LPG valid county count too low ({len(counties)} < 18); preserving old values")
        return None

    raw_start = str(data_node.get("start") or "").strip()
    m_ym = re.match(r"^(\d{4})[/\-](\d{1,2})", raw_start)
    data_month = f"{m_ym.group(1)}-{int(m_ym.group(2)):02d}" if m_ym else raw_start
    nationwide_avg = int(round(sum(counties.values()) / len(counties)))

    return {
        "dataMonth": data_month,
        "nationwideAvg": nationwide_avg,
        "counties": counties,
    }


# ==================== 2. 台灣中油天然氣民生參考牌價 ====================

def fetch_cpc_natural_gas() -> Optional[Dict[str, Any]]:
    raw_html = http_get_text(CPC_NG_URL, timeout=18)
    if not raw_html:
        return None
    txt = strip_html_text(raw_html)
    if "此頁面尚未發布" in txt or "無法顯示" in txt or len(txt) < 120:
        print("  [INFO] CPC /CP/43 page currently unpublished or maintenance; preserving verified baseline.")
        return None

    # 嘗試擷取天然氣(1) / 天然氣(2) / 家庭用戶牌價（防呆區間 5~30 元/度）
    def extract_rate(patterns: List[str]) -> Optional[float]:
        for pat in patterns:
            m = re.search(pat, txt)
            if m:
                try:
                    v = float(m.group(1))
                    if NG_MIN <= v <= NG_MAX:
                        return round(v, 2)
                except ValueError:
                    pass
        return None

    ng1 = extract_rate([r"天然氣\s*[（(]?1[）)]?[^0-9]{0,24}(\d+(?:\.\d+)?)"])
    ng2 = extract_rate([r"天然氣\s*[（(]?2[）)]?[^0-9]{0,24}(\d+(?:\.\d+)?)"])
    direct_home = extract_rate([r"(?:家庭用戶|直營家庭|民生用氣)[^0-9]{0,28}(\d+(?:\.\d+)?)"])

    if ng1 is None and ng2 is None and direct_home is None:
        print("  [INFO] CPC page did not contain parseable natural gas rates within [5, 30]; preserving baseline.")
        return None

    m_dt = re.search(r"(20\d{2})[/\-年](\d{1,2})[/\-月](\d{1,2})", txt)
    eff_from = f"{m_dt.group(1)}-{int(m_dt.group(2)):02d}-{int(m_dt.group(3)):02d}" if m_dt else None
    return {
        "ng1PerDeg": ng1,
        "ng2PerDeg": ng2,
        "cpcDirectHomePerDeg": direct_home,
        "effectiveFrom": eff_from,
    }


# ==================== 3. 異動偵測警示層（台電電價表 / 台水 / 北水指紋） ====================

def probe_taipower_fingerprint() -> Tuple[Optional[str], str]:
    raw_html = http_get_text(TAIPOWER_URL, timeout=18)
    if not raw_html:
        return None, "台電官網連線逾時或暫無法存取，保留既有基線指紋"
    pdfs = sorted(set(re.findall(r'href=["\']([^"\']*(?:電價表)[^"\']*\.pdf[^"\']*)["\']', raw_html, flags=re.I)))
    if not pdfs:
        pdfs = sorted(set(re.findall(r'href=["\']([^"\']*\.pdf[^"\']*)["\']', raw_html, flags=re.I)))
    if not pdfs:
        return None, "未在台電電價表頁偵測到 PDF 連結（可能暫時維護），保留既有指紋"

    sig_parts: List[str] = []
    for rel in pdfs[:5]:
        full = urllib.parse.urljoin(TAIPOWER_URL, rel)
        meta = http_head_meta(full)
        sig_parts.append(f"{rel}|len={meta.get('contentLength','')}|etag={meta.get('etag','')}")
    fp = sha256_short("\n".join(sig_parts))
    return fp, f"已比對 {len(sig_parts)} 份台電電價表 PDF（{', '.join(Path(urllib.parse.urlparse(p).path).name for p in pdfs[:3])}）"


def probe_water_twc_fingerprint() -> Tuple[Optional[str], str]:
    raw_html = http_get_text(TWC_URL, timeout=18)
    if not raw_html:
        return None, "台水官網暫無法連線，保留既有基線指紋"
    txt = strip_html_text(raw_html)
    if "系統維護中" in txt or "暫時無法連線" in txt or ("7.35" not in txt and "9.45" not in txt):
        return None, "台水官網系統維護中或未載入水價表，保留既有基線（不誤報改版）"
    # 僅針對關鍵費率段落（水價／度／基本費數字）建立穩定指紋，避免瀏覽人次計數干擾
    rate_tokens = re.findall(r"(?:第[一二三四]段|基本費|\d+(?:\.\d+)?\s*(?:元|度|公厘|mm))", txt)
    fp = sha256_short("|".join(rate_tokens[:120]))
    return fp, f"已比對台水費率表內容指紋（擷取 {len(rate_tokens)} 個費率特徵詞）"


def probe_water_twd_fingerprint() -> Tuple[Optional[str], str]:
    raw_html = http_get_text(TWD_URL, timeout=18)
    if not raw_html:
        return None, "北水處官網暫無法連線，保留既有基線指紋"
    txt = strip_html_text(raw_html)
    if "系統維護" in txt or len(txt) < 200:
        return None, "北水處官網暫時維護或無內容，保留既有基線"
    links = sorted(set(re.findall(r'href=["\']([^"\']*(?:cp\.aspx|News_Content)[^"\']*)["\']', raw_html, flags=re.I)))
    rate_tokens = re.findall(r"(?:水價|基本費|級距|度數|實施|民國\s*\d+年)", txt)
    fp = sha256_short("|".join(links[:30]) + "||" + "|".join(rate_tokens[:80]))
    return fp, f"已比對北水處水價資訊頁指紋（{len(links)} 筆水價連結）"


def update_change_alert(
    db: Dict[str, Any],
    alert_key: str,
    target_node: Dict[str, Any],
    new_fp: Optional[str],
    detail_msg: str,
    checked_iso: str,
) -> None:
    alerts = db.setdefault("changeAlerts", {})
    prev_fp = str(target_node.get("sourceFingerprint") or "").strip()
    if new_fp is None:
        # 來源維護或暫時斷線 -> 維持原本狀態不誤報 review_needed
        prev_alert = alerts.get(alert_key) if isinstance(alerts.get(alert_key), dict) else {}
        prev_status = prev_alert.get("status", "ok")
        alerts[alert_key] = {
            "status": prev_status,
            "detectedAt": checked_iso,
            "detail": detail_msg,
        }
        return

    if not prev_fp:
        # 首次建立基線指紋
        target_node["sourceFingerprint"] = new_fp
        alerts[alert_key] = {
            "status": "ok",
            "detectedAt": checked_iso,
            "detail": f"已建立官方基線指紋 ({new_fp[:10]})；{detail_msg}",
        }
    elif prev_fp == new_fp:
        alerts[alert_key] = {
            "status": "ok",
            "detectedAt": checked_iso,
            "detail": f"官網指紋與現行版本一致 ({new_fp[:10]})；{detail_msg}",
        }
    else:
        # 偵測到官網異動：不覆寫級距與舊指紋，標記 review_needed 等站長人工／AI 核對
        alerts[alert_key] = {
            "status": "review_needed",
            "detectedAt": checked_iso,
            "detail": f"偵測到官網費率指紋異動（舊 {prev_fp[:10]} -> 新 {new_fp[:10]}），請人工核對是否發布新版費率；{detail_msg}",
            "baselineFingerprint": prev_fp,
            "detectedFingerprint": new_fp,
        }


def main() -> int:
    parser = argparse.ArgumentParser(description="更新 FlowSystem 公用事業費率資料庫 (utility_rates_db.json)")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="輸出 utility_rates_db.json 路徑")
    parser.add_argument("--dry-run", action="store_true", help="僅列印抓取與比對結果，不寫入檔案")
    args = parser.parse_args()

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT_DIR / out_path
    if not out_path.exists():
        print(f"[ERROR] 找不到基準資料庫：{out_path}")
        return 1

    db = json.loads(out_path.read_text(encoding="utf-8-sig"))
    ts_iso = now_tw_iso()
    print(f"[INFO] 開始更新台灣公用事業費率資料庫 ({ts_iso}) ...")

    # 1. 桶裝瓦斯 22 縣市均價（數值自動寫入層）
    lpg_live = fetch_moeaea_lpg()
    if lpg_live:
        lpg_node = db["gas"]["lpg"]
        lpg_node["dataMonth"] = lpg_live["dataMonth"] or lpg_node.get("dataMonth", "")
        lpg_node["nationwideAvg"] = lpg_live["nationwideAvg"]
        lpg_node["counties"] = lpg_live["counties"]
        lpg_node["lastFetchedStatus"] = "ok"
        print(
            f"  [OK] 能源署桶裝瓦斯 20kg ({lpg_node['dataMonth']})："
            f"{len(lpg_node['counties'])} 縣市，全國均價 ${lpg_node['nationwideAvg']}/桶"
        )
    else:
        db["gas"]["lpg"]["lastFetchedStatus"] = "fallback_preserved"
        print("  [KEEP] 能源署桶裝瓦斯保留既有數值（未覆蓋）")

    # 2. 中油天然氣牌價（數值自動寫入層）
    cpc_live = fetch_cpc_natural_gas()
    if cpc_live:
        ng_node = db["gas"]["natural"]
        if cpc_live.get("ng1PerDeg") is not None:
            ng_node["ng1PerDeg"] = cpc_live["ng1PerDeg"]
        if cpc_live.get("ng2PerDeg") is not None:
            ng_node["ng2PerDeg"] = cpc_live["ng2PerDeg"]
            ng_node["referencePerDeg"] = cpc_live["ng2PerDeg"]
        if cpc_live.get("cpcDirectHomePerDeg") is not None:
            ng_node["cpcDirectHomePerDeg"] = cpc_live["cpcDirectHomePerDeg"]
        if cpc_live.get("effectiveFrom"):
            ng_node["effectiveFrom"] = cpc_live["effectiveFrom"]
        ng_node["lastFetchedStatus"] = "ok"
        print(
            f"  [OK] 中油天然氣牌價：NG1={ng_node.get('ng1PerDeg')} / NG2={ng_node.get('ng2PerDeg')} / "
            f"直營家庭={ng_node.get('cpcDirectHomePerDeg')} 元/度"
        )
    else:
        db["gas"]["natural"]["lastFetchedStatus"] = "fallback_preserved"
        print(
            f"  [KEEP] 中油天然氣保留既有基準：參考 {db['gas']['natural'].get('referencePerDeg')} 元/度 "
            f"(NG1={db['gas']['natural'].get('ng1PerDeg')}, NG2={db['gas']['natural'].get('ng2PerDeg')}, 直營={db['gas']['natural'].get('cpcDirectHomePerDeg')})"
        )

    # 3. 異動偵測警示層（台電／台水／北水）
    tpc_latest = db["electricity"][-1]
    tpc_fp, tpc_msg = probe_taipower_fingerprint()
    update_change_alert(db, "taipower", tpc_latest, tpc_fp, tpc_msg, ts_iso)
    print(f"  [CHECK] 台電電價表 -> {db['changeAlerts']['taipower']['status']}: {db['changeAlerts']['taipower']['detail']}")

    twc_latest = db["water"]["twc"][-1]
    twc_fp, twc_msg = probe_water_twc_fingerprint()
    update_change_alert(db, "waterTwc", twc_latest, twc_fp, twc_msg, ts_iso)
    print(f"  [CHECK] 台水水價表 -> {db['changeAlerts']['waterTwc']['status']}: {db['changeAlerts']['waterTwc']['detail']}")

    twd_latest = db["water"]["twd"][-1]
    twd_fp, twd_msg = probe_water_twd_fingerprint()
    update_change_alert(db, "waterTwd", twd_latest, twd_fp, twd_msg, ts_iso)
    print(f"  [CHECK] 北水處水價 -> {db['changeAlerts']['waterTwd']['status']}: {db['changeAlerts']['waterTwd']['detail']}")

    db["meta"]["updatedAt"] = ts_iso

    if args.dry_run:
        print("[DRY-RUN] 驗證完成，未寫入檔案。")
        return 0

    out_path.write_text(json.dumps(db, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[DONE] 已寫入 {out_path.name} ({out_path.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
