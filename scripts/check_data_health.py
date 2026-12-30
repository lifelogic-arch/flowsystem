#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_data_health.py — FlowSystem 全自動核心 ETF 資料健康體檢腳本 (v1.0)

功能：
1. 掃描並檢核 7 份核心 ETF JSON 資料庫：
   - etf_scale_db.json
   - etf_holdings_db.json
   - etf_nav_history.json
   - etf_div_composition_db.json
   - etf_div_calendar.json
   - etf_nav_comp_db.json
   - etf_financial_reservoir_db.json
2. 檢核三大構面：
   - 新鮮度門檻：日資料 (nav_comp / nav_history / div_calendar) > 5 天警示、月規模 (scale) > 45 天警示、
     半年報 (financial_reservoir) > 200 天黃燈提醒 (warn)。
   - 投信改版偵測：etf_nav_comp_db.json 排除雲端擋海外 IP 之 firstbank 與 hnitc 後，
     若有其餘投信失敗或雲端正常投信數 < 19 家即標記為紅燈 (critical) 並點名投信名稱。
   - 完整性與防呆：JSON 合法非空、檔數不低於基準安全門檻、成分股權重 <= 105%、
     配息組成總和 95%～105%、近半年配息日曆缺 payDate 數為 0。
3. 產出輕量 data_health_status.json（含 overallStatus、checks 與一鍵貼給 Antigravity 的 repairPrompt）。
4. 支援 --strict-exit：僅在 overallStatus == "critical" 時回傳 exit code 1（ok / warn 均回傳 0）。

使用方式：
  python scripts/check_data_health.py
  python scripts/check_data_health.py --strict-exit
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TW_TZ = dt.timezone(dt.timedelta(hours=8))
ROOT_DIR = Path(__file__).resolve().parent.parent
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# 已知雲端 runner（海外 IP）封鎖清單，不列入紅燈改版誤報
CLOUD_GEO_EXCLUDED_PROVIDERS = {"firstbank", "hnitc"}
MIN_OK_PROVIDERS = 19

# 各核心資料庫最低合理檔數基準（防範上游改版造成資料庫異常驟降）
MIN_COUNT_FLOORS = {
    "etf_scale_db.json": 300,
    "etf_holdings_db.json": 300,
    "etf_nav_history.json": 300,
    "etf_div_composition_db.json": 200,
    "etf_div_calendar.json": 230,
    "etf_nav_comp_db.json": 150,
    "etf_financial_reservoir_db.json": 150,
}

STATUS_RANK = {"ok": 0, "warn": 1, "critical": 2}


def worst_status(*statuses: str) -> str:
    best = "ok"
    for s in statuses:
        if STATUS_RANK.get(s, 0) > STATUS_RANK.get(best, 0):
            best = s
    return best


def parse_date_from_any(raw: Any) -> Optional[dt.date]:
    s = str(raw or "").strip()
    if not s:
        return None
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", s)
    if not m:
        return None
    try:
        return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def load_json_safe(path: Path) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    if not path.exists():
        return None, "檔案不存在"
    size = path.stat().st_size
    if size < 200:
        return None, f"檔案異常過小 ({size} bytes)"
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or not data:
            return None, "根節點非有效 JSON 物件"
        return data, None
    except Exception as exc:
        return None, f"JSON 解析失敗：{exc}"


def evaluate_freshness(
    updated_dt: Optional[dt.date],
    today: dt.date,
    warn_days: Optional[int],
    crit_days: Optional[int],
) -> Tuple[str, Optional[int], str]:
    if updated_dt is None:
        return "critical", None, "缺少有效 updatedAt 日期"
    age = max(0, (today - updated_dt).days)
    if crit_days is not None and age > crit_days:
        return "critical", age, f"已 {age} 天未更新（逾 {crit_days} 天紅燈門檻）"
    if warn_days is not None and age > warn_days:
        return "warn", age, f"已 {age} 天未更新（逾 {warn_days} 天提醒門檻）"
    return "ok", age, f"{age} 天前更新"


def check_scale_db(root: Path, today: dt.date) -> Dict[str, Any]:
    fname = "etf_scale_db.json"
    data, err = load_json_safe(root / fname)
    if err or not data:
        return {"id": "scale", "name": "全市場 ETF 規模庫", "file": fname, "status": "critical", "updatedAt": "", "ageDays": None, "count": 0, "message": err or "讀取失敗"}

    cat = data.get("catalog") or {}
    months = data.get("months") or {}
    cnt = len(cat) if isinstance(cat, dict) else 0
    upd_dt = parse_date_from_any(data.get("updatedAt"))
    f_status, age, f_msg = evaluate_freshness(upd_dt, today, warn_days=38, crit_days=45)

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")
    if not isinstance(months, dict) or len(months) < 12:
        status = worst_status(status, "critical")
        issues.append(f"歷史月份數異常（{len(months) if isinstance(months, dict) else 0}）")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{len(months)} 個月，{f_msg}）"
    return {
        "id": "scale",
        "name": "全市場 ETF 規模庫",
        "file": fname,
        "status": status,
        "updatedAt": upd_dt.isoformat() if upd_dt else "",
        "ageDays": age,
        "count": cnt,
        "message": msg,
    }


def check_holdings_db(root: Path, today: dt.date) -> Dict[str, Any]:
    fname = "etf_holdings_db.json"
    data, err = load_json_safe(root / fname)
    if err or not data:
        return {"id": "holdings", "name": "ETF 成分股穿透庫", "file": fname, "status": "critical", "updatedAt": "", "ageDays": None, "count": 0, "message": err or "讀取失敗"}

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    upd_dt = parse_date_from_any(data.get("updatedAt"))
    f_status, age, f_msg = evaluate_freshness(upd_dt, today, warn_days=14, crit_days=28)

    empty_codes: List[str] = []
    over_codes: List[str] = []
    bad_w_codes: List[str] = []
    for code, obj in items.items():
        hs = obj.get("holdings") if isinstance(obj, dict) else None
        if not isinstance(hs, list) or len(hs) == 0:
            empty_codes.append(code)
            continue
        tot_w = 0.0
        bad_w = False
        for h in hs:
            w = h.get("weight") if isinstance(h, dict) else None
            if not isinstance(w, (int, float)) or w <= 0 or w > 100:
                bad_w = True
            else:
                tot_w += float(w)
        if bad_w:
            bad_w_codes.append(code)
        if tot_w > 105.0:
            over_codes.append(f"{code}({tot_w:.1f}%)")

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")
    if empty_codes:
        status = worst_status(status, "critical")
        issues.append(f"空成分股陣列 {len(empty_codes)} 檔: {', '.join(empty_codes[:5])}")
    if bad_w_codes:
        status = worst_status(status, "critical")
        issues.append(f"非法權重值 {len(bad_w_codes)} 檔: {', '.join(bad_w_codes[:5])}")
    if over_codes:
        status = worst_status(status, "critical")
        issues.append(f"權重總和 >105% 共 {len(over_codes)} 檔: {', '.join(over_codes[:5])}")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔、0 異常，{f_msg}）"
    return {
        "id": "holdings",
        "name": "ETF 成分股穿透庫",
        "file": fname,
        "status": status,
        "updatedAt": upd_dt.isoformat() if upd_dt else "",
        "ageDays": age,
        "count": cnt,
        "message": msg,
    }


def check_nav_history_db(root: Path, today: dt.date) -> Dict[str, Any]:
    fname = "etf_nav_history.json"
    data, err = load_json_safe(root / fname)
    if err or not data:
        return {"id": "nav_history", "name": "逐日折溢價歷史庫", "file": fname, "status": "critical", "updatedAt": "", "ageDays": None, "count": 0, "message": err or "讀取失敗"}

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    upd_dt = parse_date_from_any(data.get("updatedAt"))
    f_status, age, f_msg = evaluate_freshness(upd_dt, today, warn_days=None, crit_days=5)

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔，{f_msg}）"
    return {
        "id": "nav_history",
        "name": "逐日折溢價歷史庫",
        "file": fname,
        "status": status,
        "updatedAt": upd_dt.isoformat() if upd_dt else "",
        "ageDays": age,
        "count": cnt,
        "message": msg,
    }


def check_div_composition_db(root: Path, today: dt.date) -> Dict[str, Any]:
    fname = "etf_div_composition_db.json"
    data, err = load_json_safe(root / fname)
    if err or not data:
        return {"id": "div_comp", "name": "歷次配息組成庫 (54C/76W)", "file": fname, "status": "critical", "updatedAt": "", "ageDays": None, "count": 0, "message": err or "讀取失敗"}

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    upd_dt = parse_date_from_any(data.get("updatedAt"))
    f_status, age, f_msg = evaluate_freshness(upd_dt, today, warn_days=14, crit_days=35)

    total_recs = 0
    bad_recs: List[str] = []
    for code, rows in items.items():
        if not isinstance(rows, list) or len(rows) == 0:
            bad_recs.append(f"{code}(空)")
            continue
        for r in rows:
            total_recs += 1
            amt = r.get("amt", 0)
            vals = [r.get("p54c", 0), r.get("pEq", 0), r.get("pCap", 0), r.get("pOther", 0)]
            if not isinstance(amt, (int, float)) or amt <= 0 or any(not isinstance(v, (int, float)) or v < 0 or v > 100.01 for v in vals):
                bad_recs.append(f"{code}@{r.get('exDate')}")
                continue
            s = sum(vals)
            if s < 95.0 or s > 105.0:
                bad_recs.append(f"{code}@{r.get('exDate')}({s:.1f}%)")

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")
    if bad_recs:
        status = worst_status(status, "critical")
        issues.append(f"配息組成比例異常 {len(bad_recs)} 筆: {', '.join(bad_recs[:5])}")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{total_recs} 筆、0 異常，{f_msg}）"
    return {
        "id": "div_comp",
        "name": "歷次配息組成庫 (54C/76W)",
        "file": fname,
        "status": status,
        "updatedAt": upd_dt.isoformat() if upd_dt else "",
        "ageDays": age,
        "count": cnt,
        "records": total_recs,
        "message": msg,
    }


def check_div_calendar_db(root: Path, today: dt.date) -> Dict[str, Any]:
    fname = "etf_div_calendar.json"
    data, err = load_json_safe(root / fname)
    if err or not data:
        return {"id": "div_calendar", "name": "全市場配息日曆庫", "file": fname, "status": "critical", "updatedAt": "", "ageDays": None, "count": 0, "message": err or "讀取失敗"}

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    upd_dt = parse_date_from_any(data.get("updatedAt"))
    f_status, age, f_msg = evaluate_freshness(upd_dt, today, warn_days=None, crit_days=5)

    cutoff_180 = (today - dt.timedelta(days=180)).isoformat()
    total_evs = 0
    bad_evs: List[str] = []
    missing_pay_180: List[str] = []

    for code, node in items.items():
        evs = node.get("events", []) if isinstance(node, dict) else (node if isinstance(node, list) else [])
        for ev in evs:
            total_evs += 1
            ex = str(ev.get("ex") or "")
            pay = str(ev.get("pay") or "")
            div = ev.get("div")
            pend = bool(ev.get("pending"))
            if not ISO_DATE_RE.match(ex):
                bad_evs.append(f"{code}(bad ex={ex})")
                continue
            if pay and (not ISO_DATE_RE.match(pay) or ex > pay):
                bad_evs.append(f"{code}@{ex}(bad pay={pay})")
            if not pend and (not isinstance(div, (int, float)) or div <= 0):
                bad_evs.append(f"{code}@{ex}(bad div={div})")
            if not pay and ex >= cutoff_180:
                missing_pay_180.append(f"{code}@{ex}")

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")
    if bad_evs:
        status = worst_status(status, "critical")
        issues.append(f"日期／金額異常 {len(bad_evs)} 筆: {', '.join(bad_evs[:5])}")
    if missing_pay_180:
        status = worst_status(status, "critical")
        issues.append(f"近半年缺發放日 {len(missing_pay_180)} 筆: {', '.join(missing_pay_180[:5])}")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{total_evs} 筆、近半年缺 payDate=0，{f_msg}）"
    return {
        "id": "div_calendar",
        "name": "全市場配息日曆庫",
        "file": fname,
        "status": status,
        "updatedAt": upd_dt.isoformat() if upd_dt else "",
        "ageDays": age,
        "count": cnt,
        "records": total_evs,
        "message": msg,
    }


def check_nav_comp_db(root: Path, today: dt.date) -> Tuple[Dict[str, Any], int, int]:
    fname = "etf_nav_comp_db.json"
    data, err = load_json_safe(root / fname)
    if err or not data:
        return (
            {"id": "nav_comp", "name": "投信淨值組成庫 (23家)", "file": fname, "status": "critical", "updatedAt": "", "ageDays": None, "count": 0, "failedProviders": [], "message": err or "讀取失敗"},
            0,
            0,
        )

    items = data.get("items") or {}
    providers = data.get("providers") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    upd_dt = parse_date_from_any(data.get("updatedAt"))
    f_status, age, f_msg = evaluate_freshness(upd_dt, today, warn_days=None, crit_days=5)

    ok_providers: List[str] = []
    failed_providers: List[Dict[str, str]] = []
    geo_excluded_errors: List[str] = []

    for pkey, pinfo in sorted(providers.items()):
        if not isinstance(pinfo, dict):
            continue
        pname = str(pinfo.get("name") or pkey)
        pstatus = str(pinfo.get("status") or "").lower()
        perr = str(pinfo.get("error") or "").strip()
        if pstatus == "ok":
            ok_providers.append(pkey)
        elif pkey in CLOUD_GEO_EXCLUDED_PROVIDERS:
            geo_excluded_errors.append(f"{pname}({pkey})")
        else:
            failed_providers.append({
                "key": pkey,
                "name": pname,
                "error": perr[:120] if perr else "status != ok",
            })

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")
    if failed_providers:
        status = worst_status(status, "critical")
        names = "、".join(f"{fp['name']}({fp['key']})" for fp in failed_providers)
        issues.append(f"投信改版或抓取失敗 {len(failed_providers)} 家：{names}")
    if len(ok_providers) < MIN_OK_PROVIDERS:
        status = worst_status(status, "critical")
        issues.append(f"雲端正常投信僅 {len(ok_providers)} 家（低於門檻 {MIN_OK_PROVIDERS} 家）")

    geo_note = f"；略過已知海外 IP 阻擋 {len(geo_excluded_errors)} 家" if geo_excluded_errors else ""
    msg = "；".join(issues) if issues else f"正常（{cnt} 檔、雲端 {len(ok_providers)}/{len(providers) - len(CLOUD_GEO_EXCLUDED_PROVIDERS)} 家投信全綠{geo_note}，{f_msg}）"
    return (
        {
            "id": "nav_comp",
            "name": "投信淨值組成庫 (23家)",
            "file": fname,
            "status": status,
            "updatedAt": upd_dt.isoformat() if upd_dt else "",
            "ageDays": age,
            "count": cnt,
            "providersOk": len(ok_providers),
            "providersTotal": len(providers),
            "failedProviders": failed_providers,
            "message": msg,
        },
        len(ok_providers),
        len(providers),
    )


def check_financial_reservoir_db(root: Path, today: dt.date) -> Dict[str, Any]:
    fname = "etf_financial_reservoir_db.json"
    data, err = load_json_safe(root / fname)
    if err or not data:
        return {"id": "reservoir", "name": "半年報資本利得水庫庫", "file": fname, "status": "critical", "updatedAt": "", "ageDays": None, "count": 0, "message": err or "讀取失敗"}

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    upd_dt = parse_date_from_any(data.get("updatedAt"))
    # 半年報逾 200 天僅給 warn 提醒（不觸發紅燈 critical）
    f_status, age, f_msg = evaluate_freshness(upd_dt, today, warn_days=200, crit_days=None)

    issues: List[str] = []
    status = f_status
    if f_status == "warn":
        issues.append(f"半年報已 {age} 天未更新（逾 200 天，建議安排抓取最新 MOPS 財報）")
    elif f_status == "critical":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔財報水庫，{f_msg}）"
    return {
        "id": "reservoir",
        "name": "半年報資本利得水庫庫",
        "file": fname,
        "status": status,
        "updatedAt": upd_dt.isoformat() if upd_dt else "",
        "ageDays": age,
        "count": cnt,
        "message": msg,
    }


def build_repair_prompt(overall: str, checked_at: str, checks: List[Dict[str, Any]]) -> str:
    if overall == "ok":
        return f"[{checked_at}] FlowSystem 7 份核心 ETF 資料庫全數綠燈正常，目前無須進廠維修。"

    lines = [
        f"FlowSystem 自動資料健康體檢於 {checked_at} 偵測到【{'紅燈異常 (CRITICAL)' if overall == 'critical' else '黃燈提醒 (WARN)'}】，請協助排查並修復以下項目（遵守既有資料庫無損增量合併與 GitHub Actions 相容原則）：",
        "",
    ]
    for chk in checks:
        if chk["status"] == "ok":
            continue
        tag = "CRITICAL" if chk["status"] == "critical" else "WARN"
        lines.append(f"- [{tag}] {chk['name']} ({chk['file']})：{chk['message']}")
        if chk.get("failedProviders"):
            for fp in chk["failedProviders"]:
                lines.append(f"    * 失敗投信：{fp['name']} ({fp['key']}) — {fp['error']}")
    lines.extend([
        "",
        "請在本機重現並定位根因（若為投信官網改版請更新對應解析規則），完成修復後實跑驗證並跑一次 python scripts/check_data_health.py 確認全綠。",
    ])
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="FlowSystem ETF 資料庫健康體檢")
    parser.add_argument("--out", default="data_health_status.json", help="輸出健康狀態 JSON 路徑")
    parser.add_argument("--strict-exit", action="store_true", help="僅在 overallStatus == critical 時回傳 exit code 1")
    args = parser.parse_args()

    now_tw = dt.datetime.now(TW_TZ)
    today = now_tw.date()
    checked_at = now_tw.strftime("%Y-%m-%d %H:%M UTC+8")

    chk_scale = check_scale_db(ROOT_DIR, today)
    chk_holdings = check_holdings_db(ROOT_DIR, today)
    chk_nav_hist = check_nav_history_db(ROOT_DIR, today)
    chk_div_comp = check_div_composition_db(ROOT_DIR, today)
    chk_div_cal = check_div_calendar_db(ROOT_DIR, today)
    chk_nav_comp, nav_ok, nav_tot = check_nav_comp_db(ROOT_DIR, today)
    chk_reservoir = check_financial_reservoir_db(ROOT_DIR, today)

    checks = [
        chk_scale,
        chk_holdings,
        chk_nav_hist,
        chk_div_comp,
        chk_div_cal,
        chk_nav_comp,
        chk_reservoir,
    ]

    overall = worst_status(*(c["status"] for c in checks))
    ok_cnt = sum(1 for c in checks if c["status"] == "ok")
    warn_cnt = sum(1 for c in checks if c["status"] == "warn")
    crit_cnt = sum(1 for c in checks if c["status"] == "critical")

    if overall == "ok":
        summary = f"全部 {len(checks)} 項核心資料庫健康綠燈（雲端投信 {nav_ok}/{max(1, nav_tot - len(CLOUD_GEO_EXCLUDED_PROVIDERS))} 家正常、0 異常）"
    elif overall == "warn":
        summary = f"共 {warn_cnt} 項黃燈提醒（{ok_cnt}/{len(checks)} 正常），建議擇期檢視更新"
    else:
        summary = f"偵測到 {crit_cnt} 項紅燈異常（{warn_cnt} 黃燈、{ok_cnt} 正常），建議盡速進廠維修"

    repair_prompt = build_repair_prompt(overall, checked_at, checks)

    report = {
        "version": "1.0",
        "checkedAt": checked_at,
        "overallStatus": overall,
        "summary": summary,
        "stats": {
            "totalChecks": len(checks),
            "ok": ok_cnt,
            "warn": warn_cnt,
            "critical": crit_cnt,
            "navProvidersOk": nav_ok,
            "navProvidersTotal": nav_tot,
        },
        "checks": checks,
        "repairPrompt": repair_prompt,
    }

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT_DIR / out_path
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    icon = {"ok": "OK", "warn": "WARN", "critical": "CRITICAL"}[overall]
    print(f"[HEALTH:{icon}] {summary} -> {out_path.name}")
    for c in checks:
        print(f"  [{c['status'].upper():<8}] {c['file']:<34} | {c['message']}")

    if args.strict_exit and overall == "critical":
        print("[STRICT-EXIT] overallStatus=critical -> exiting with code 1 to trigger CI alert.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
