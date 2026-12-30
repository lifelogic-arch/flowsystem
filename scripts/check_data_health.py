#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_data_health.py — FlowSystem 全自動核心 ETF 資料健康體檢腳本 (v2.0)

功能：
1. 掃描並檢核 7 份核心 ETF JSON 資料庫：
   - etf_scale_db.json
   - etf_holdings_db.json
   - etf_nav_history.json
   - etf_div_composition_db.json
   - etf_div_calendar.json
   - etf_nav_comp_db.json
   - etf_financial_reservoir_db.json
2. 精確台灣時間（UTC+8）：
   - 優先擷取 JSON 內建 updatedAt / generatedAt / timestamp（若含精確時分則標註「資料內建」）；
   - 若 JSON 僅有日期 YYYY-MM-DD，於實際檔案修改日期吻合時取 mtime 精確時分（標註「檔案時間」），絕不捏造假時分。
   - 同步產出 formattedUpdatedAt（如「2026年12月31日 上午04:56」）與 ageText（如「距今 2 小時 37 分」）。
3. 投信改版與 23 家明細偵測：
   - 動態計算 providersSummary（total / ok / skippedGeo / failed），徹底修正分母硬編碼問題。
   - 輸出 providersDetail 陣列（含 id / name / status / etfCount / lastUpdated / note），
     將失敗與海外 IP 阻擋略過之投信排於最前，一目了然。
4. 產出輕量 data_health_status.json（含 overallStatus、checks、providersSummary、providersDetail 與 repairPrompt）。
5. 支援 --strict-exit：僅在 overallStatus == "critical" 時回傳 exit code 1（ok / warn 均回傳 0）。

使用方式：
  python scripts/check_data_health.py
  python scripts/check_data_health.py --strict-exit
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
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


def format_file_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.2f} MB"
    if num_bytes >= 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes} B"


def format_tw_datetime(d: dt.datetime) -> str:
    tw = d.astimezone(TW_TZ)
    period = "上午" if tw.hour < 12 else "下午"
    h12 = 12 if tw.hour in (0, 12) else (tw.hour % 12)
    return f"{tw.year}年{tw.month}月{tw.day}日 {period}{h12:02d}:{tw.minute:02d}"


def format_tw_date_only(d: dt.date) -> str:
    return f"{d.year}年{d.month}月{d.day}日"


def parse_timestamp_string(raw: Any) -> Tuple[Optional[dt.datetime], Optional[dt.date], bool]:
    """Parse raw timestamp string -> (datetime_tw_or_none, date_or_none, has_time)."""
    s = str(raw or "").strip()
    if not s:
        return None, None, False

    # 1. Full ISO 8601 datetime with timezone or Z (e.g. 2026-12-29T20:52:17.784+00:00)
    m_iso = re.match(
        r"^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$",
        s,
    )
    if m_iso:
        y, mo, da, hh, mm = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3)), int(m_iso.group(4)), int(m_iso.group(5))
        ss = int(m_iso.group(6) or 0)
        tz_raw = m_iso.group(7)
        try:
            if tz_raw == "Z":
                tz = dt.timezone.utc
            elif tz_raw:
                tz_clean = tz_raw.replace(":", "")
                sign = 1 if tz_clean[0] == "+" else -1
                th, tm = int(tz_clean[1:3]), int(tz_clean[3:5])
                tz = dt.timezone(dt.timedelta(minutes=sign * (th * 60 + tm)))
            else:
                tz = TW_TZ
            parsed_dt = dt.datetime(y, mo, da, hh, mm, ss, tzinfo=tz).astimezone(TW_TZ)
            return parsed_dt, parsed_dt.date(), True
        except ValueError:
            pass

    # 2. Date-only YYYY-MM-DD (or YYYY/MM/DD)
    m_d = re.search(r"(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})", s)
    if m_d:
        try:
            d_obj = dt.date(int(m_d.group(1)), int(m_d.group(2)), int(m_d.group(3)))
            return None, d_obj, False
        except ValueError:
            pass

    return None, None, False


def resolve_file_timestamp(
    data: Dict[str, Any],
    path: Path,
    now_tw: dt.datetime,
) -> Dict[str, Any]:
    """
    Resolve exact real timestamp without fabricating fake HH:MM:
    Priority:
      1) JSON updatedAt / generatedAt / timestamp with explicit HH:MM -> timeSource='資料內建'
      2) JSON date-only YYYY-MM-DD + filesystem mtime matching that same date -> timeSource='檔案時間'
      3) JSON date-only YYYY-MM-DD (when mtime date differs, e.g. git checkout) -> date-only, timeSource='資料內建'
      4) Missing JSON timestamp -> filesystem mtime -> timeSource='檔案時間'
    """
    raw_ts = data.get("updatedAt") or data.get("generatedAt") or data.get("timestamp") or ""
    parsed_dt, parsed_date, has_time = parse_timestamp_string(raw_ts)
    mtime_dt = dt.datetime.fromtimestamp(path.stat().st_mtime, tz=TW_TZ)

    if has_time and parsed_dt is not None:
        final_dt = parsed_dt
        final_date = parsed_dt.date()
        time_source = "資料內建"
        formatted = format_tw_datetime(final_dt)
        iso_str = final_dt.strftime("%Y-%m-%d %H:%M")
        use_time = True
    elif parsed_date is not None:
        if mtime_dt.date() == parsed_date:
            final_dt = mtime_dt
            final_date = parsed_date
            time_source = "檔案時間"
            formatted = format_tw_datetime(final_dt)
            iso_str = final_dt.strftime("%Y-%m-%d %H:%M")
            use_time = True
        else:
            final_dt = None
            final_date = parsed_date
            time_source = "資料內建"
            formatted = format_tw_date_only(final_date)
            iso_str = final_date.isoformat()
            use_time = False
    else:
        final_dt = mtime_dt
        final_date = mtime_dt.date()
        time_source = "檔案時間"
        formatted = format_tw_datetime(final_dt)
        iso_str = final_dt.strftime("%Y-%m-%d %H:%M")
        use_time = True

    age_days = max(0, (now_tw.date() - final_date).days)
    if use_time and final_dt is not None:
        delta_sec = max(0, int((now_tw - final_dt).total_seconds()))
        if delta_sec < 60:
            age_text = "剛剛更新"
        elif delta_sec < 3600:
            age_text = f"距今 {delta_sec // 60} 分鐘"
        elif delta_sec < 86400:
            hrs = delta_sec // 3600
            mins = (delta_sec % 3600) // 60
            age_text = f"距今 {hrs} 小時 {mins} 分" if mins > 0 else f"距今 {hrs} 小時"
        else:
            d_cnt = delta_sec // 86400
            hrs = (delta_sec % 86400) // 3600
            age_text = f"{d_cnt} 天 {hrs} 小時前" if hrs > 0 else f"{d_cnt} 天前"
    else:
        age_text = "今日更新" if age_days == 0 else f"{age_days} 天前"

    return {
        "updatedAt": iso_str,
        "updatedDate": final_date,
        "formattedUpdatedAt": formatted,
        "timeSource": time_source,
        "ageDays": age_days,
        "ageText": age_text,
    }


def load_json_safe(path: Path) -> Tuple[Optional[Dict[str, Any]], int, Optional[str]]:
    if not path.exists():
        return None, 0, "檔案不存在"
    size = path.stat().st_size
    if size < 200:
        return None, size, f"檔案異常過小 ({size} bytes)"
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or not data:
            return None, size, "根節點非有效 JSON 物件"
        return data, size, None
    except Exception as exc:
        return None, size, f"JSON 解析失敗：{exc}"


def evaluate_freshness(
    age_days: Optional[int],
    age_text: str,
    warn_days: Optional[int],
    crit_days: Optional[int],
) -> Tuple[str, str]:
    if age_days is None:
        return "critical", "缺少有效更新日期"
    if crit_days is not None and age_days > crit_days:
        return "critical", f"已 {age_days} 天未更新（逾 {crit_days} 天紅燈門檻）"
    if warn_days is not None and age_days > warn_days:
        return "warn", f"已 {age_days} 天未更新（逾 {warn_days} 天提醒門檻）"
    return "ok", age_text


def build_error_check(cid: str, name: str, fname: str, size: int, threshold_text: str, err: str) -> Dict[str, Any]:
    return {
        "id": cid,
        "name": name,
        "file": fname,
        "status": "critical",
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": "",
        "formattedUpdatedAt": "無有效時間",
        "timeSource": "未知",
        "ageDays": None,
        "ageText": "無法計算",
        "thresholdText": threshold_text,
        "count": 0,
        "guardrailSummary": "檔案讀取異常",
        "message": err or "讀取失敗",
    }


def check_scale_db(root: Path, now_tw: dt.datetime) -> Dict[str, Any]:
    fname = "etf_scale_db.json"
    threshold_text = "上限 45 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("scale", "全市場 ETF 規模庫", fname, size, threshold_text, err or "讀取失敗")

    cat = data.get("catalog") or {}
    months = data.get("months") or {}
    cnt = len(cat) if isinstance(cat, dict) else 0
    m_cnt = len(months) if isinstance(months, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=38, crit_days=45)

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")
    if m_cnt < 12:
        status = worst_status(status, "critical")
        issues.append(f"歷史月份數異常（{m_cnt}）")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{m_cnt} 個月，{ts['ageText']}）"
    return {
        "id": "scale",
        "name": "全市場 ETF 規模庫",
        "file": fname,
        "status": status,
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": ts["updatedAt"],
        "formattedUpdatedAt": ts["formattedUpdatedAt"],
        "timeSource": ts["timeSource"],
        "ageDays": ts["ageDays"],
        "ageText": ts["ageText"],
        "thresholdText": threshold_text,
        "count": cnt,
        "records": m_cnt,
        "guardrailSummary": f"{cnt} 檔／{m_cnt} 個月",
        "message": msg,
    }


def check_holdings_db(root: Path, now_tw: dt.datetime) -> Dict[str, Any]:
    fname = "etf_holdings_db.json"
    threshold_text = "上限 28 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("holdings", "ETF 成分股穿透庫", fname, size, threshold_text, err or "讀取失敗")

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=14, crit_days=28)

    total_rows = 0
    empty_codes: List[str] = []
    over_codes: List[str] = []
    bad_w_codes: List[str] = []
    for code, obj in items.items():
        hs = obj.get("holdings") if isinstance(obj, dict) else None
        if not isinstance(hs, list) or len(hs) == 0:
            empty_codes.append(code)
            continue
        total_rows += len(hs)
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

    anom_total = len(empty_codes) + len(bad_w_codes) + len(over_codes)
    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{total_rows:,} 筆成分股、0 異常，{ts['ageText']}）"
    return {
        "id": "holdings",
        "name": "ETF 成分股穿透庫",
        "file": fname,
        "status": status,
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": ts["updatedAt"],
        "formattedUpdatedAt": ts["formattedUpdatedAt"],
        "timeSource": ts["timeSource"],
        "ageDays": ts["ageDays"],
        "ageText": ts["ageText"],
        "thresholdText": threshold_text,
        "count": cnt,
        "records": total_rows,
        "guardrailSummary": f"權重 ≤105%（異常 {anom_total}）",
        "message": msg,
    }


def check_nav_history_db(root: Path, now_tw: dt.datetime) -> Dict[str, Any]:
    fname = "etf_nav_history.json"
    threshold_text = "上限 5 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("nav_history", "逐日折溢價歷史庫", fname, size, threshold_text, err or "讀取失敗")

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    total_pts = sum(len(v) for v in items.values() if isinstance(v, list))
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=None, crit_days=5)

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{total_pts:,} 筆日序列，{ts['ageText']}）"
    return {
        "id": "nav_history",
        "name": "逐日折溢價歷史庫",
        "file": fname,
        "status": status,
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": ts["updatedAt"],
        "formattedUpdatedAt": ts["formattedUpdatedAt"],
        "timeSource": ts["timeSource"],
        "ageDays": ts["ageDays"],
        "ageText": ts["ageText"],
        "thresholdText": threshold_text,
        "count": cnt,
        "records": total_pts,
        "guardrailSummary": f"{cnt} 檔（底線 {MIN_COUNT_FLOORS[fname]}）",
        "message": msg,
    }


def check_div_composition_db(root: Path, now_tw: dt.datetime) -> Dict[str, Any]:
    fname = "etf_div_composition_db.json"
    threshold_text = "上限 35 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("div_comp", "歷次配息組成庫 (54C/76W)", fname, size, threshold_text, err or "讀取失敗")

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=14, crit_days=35)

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

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{total_recs:,} 筆、0 異常，{ts['ageText']}）"
    return {
        "id": "div_comp",
        "name": "歷次配息組成庫 (54C/76W)",
        "file": fname,
        "status": status,
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": ts["updatedAt"],
        "formattedUpdatedAt": ts["formattedUpdatedAt"],
        "timeSource": ts["timeSource"],
        "ageDays": ts["ageDays"],
        "ageText": ts["ageText"],
        "thresholdText": threshold_text,
        "count": cnt,
        "records": total_recs,
        "guardrailSummary": f"組成 95%~105%（異常 {len(bad_recs)}）",
        "message": msg,
    }


def check_div_calendar_db(root: Path, now_tw: dt.datetime) -> Dict[str, Any]:
    fname = "etf_div_calendar.json"
    threshold_text = "上限 5 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("div_calendar", "全市場配息日曆庫", fname, size, threshold_text, err or "讀取失敗")

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=None, crit_days=5)

    cutoff_180 = (now_tw.date() - dt.timedelta(days=180)).isoformat()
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

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{total_evs:,} 筆、近半年缺 payDate=0，{ts['ageText']}）"
    return {
        "id": "div_calendar",
        "name": "全市場配息日曆庫",
        "file": fname,
        "status": status,
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": ts["updatedAt"],
        "formattedUpdatedAt": ts["formattedUpdatedAt"],
        "timeSource": ts["timeSource"],
        "ageDays": ts["ageDays"],
        "ageText": ts["ageText"],
        "thresholdText": threshold_text,
        "count": cnt,
        "records": total_evs,
        "guardrailSummary": f"近半年缺 payDate={len(missing_pay_180)}／異常 {len(bad_evs)}",
        "message": msg,
    }


def check_nav_comp_db(root: Path, now_tw: dt.datetime) -> Tuple[Dict[str, Any], Dict[str, Any], List[Dict[str, Any]]]:
    fname = "etf_nav_comp_db.json"
    threshold_text = "上限 5 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        empty_summary = {"total": 0, "ok": 0, "skippedGeo": 0, "failed": 0, "skippedGeoNames": [], "failedNames": [], "text": "無法讀取投信清單"}
        chk = build_error_check("nav_comp", "投信淨值組成庫 (23家)", fname, size, threshold_text, err or "讀取失敗")
        chk["providersOk"] = 0
        chk["providersTotal"] = 0
        chk["failedProviders"] = []
        return chk, empty_summary, []

    items = data.get("items") or {}
    providers = data.get("providers") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=None, crit_days=5)

    # 統計每家投信在 items 中實際收錄檔數與最新資料日期
    item_counts_by_prov: Dict[str, int] = {}
    item_latest_date_by_prov: Dict[str, str] = {}
    for _code, it in items.items():
        if not isinstance(it, dict):
            continue
        pk = str(it.get("provider") or "").strip()
        if not pk:
            continue
        item_counts_by_prov[pk] = item_counts_by_prov.get(pk, 0) + 1
        d_str = str(it.get("date") or "").strip()
        if d_str and d_str > item_latest_date_by_prov.get(pk, ""):
            item_latest_date_by_prov[pk] = d_str

    providers_detail: List[Dict[str, Any]] = []
    ok_list: List[Dict[str, Any]] = []
    skipped_geo_list: List[Dict[str, Any]] = []
    failed_list: List[Dict[str, Any]] = []

    for pkey, pinfo in sorted(providers.items()):
        if not isinstance(pinfo, dict):
            continue
        pname = str(pinfo.get("name") or pkey)
        pstatus_raw = str(pinfo.get("status") or "").lower()
        perr = re.sub(r"\s+", " ", str(pinfo.get("error") or "")).strip()
        etf_cnt = int(pinfo.get("count") or item_counts_by_prov.get(pkey, 0))
        raw_upd = str(pinfo.get("updatedAt") or item_latest_date_by_prov.get(pkey) or "").strip()
        p_dt, p_date, p_has_time = parse_timestamp_string(raw_upd)
        if p_has_time and p_dt is not None:
            fmt_upd = format_tw_datetime(p_dt)
        elif p_date is not None:
            fmt_upd = format_tw_date_only(p_date)
        else:
            fmt_upd = raw_upd or "無紀錄"

        if pstatus_raw == "ok":
            st = "ok"
            note = "正常抓取完成"
            entry = {
                "id": pkey,
                "name": pname,
                "status": st,
                "etfCount": etf_cnt,
                "lastUpdated": fmt_upd,
                "rawUpdatedAt": raw_upd,
                "note": note,
            }
            ok_list.append(entry)
        elif pkey in CLOUD_GEO_EXCLUDED_PROVIDERS:
            st = "skipped_geo"
            short_err = perr[:90] + ("…" if len(perr) > 90 else "") if perr else "雲端海外 IP 遭網站阻擋，已保留舊資料"
            note = f"已知海外 IP 阻擋略過（不計紅燈）：{short_err}"
            entry = {
                "id": pkey,
                "name": pname,
                "status": st,
                "etfCount": etf_cnt,
                "lastUpdated": fmt_upd,
                "rawUpdatedAt": raw_upd,
                "note": note,
            }
            skipped_geo_list.append(entry)
        else:
            st = "failed"
            note = perr[:140] if perr else "官網可能改版或抓取失敗（status != ok）"
            entry = {
                "id": pkey,
                "name": pname,
                "status": st,
                "etfCount": etf_cnt,
                "lastUpdated": fmt_upd,
                "rawUpdatedAt": raw_upd,
                "note": note,
            }
            failed_list.append(entry)

    # 排序：失敗紅燈最前 -> 海外阻擋略過其次 -> 正常依收錄檔數由大到小
    ok_list.sort(key=lambda x: (-x["etfCount"], x["id"]))
    providers_detail = failed_list + skipped_geo_list + ok_list

    total_p = len(providers_detail)
    ok_cnt = len(ok_list)
    skip_cnt = len(skipped_geo_list)
    fail_cnt = len(failed_list)
    skip_names = [x["name"] for x in skipped_geo_list]
    fail_names = [x["name"] for x in failed_list]

    summary_parts = [f"正常 {ok_cnt} / {total_p} 家"]
    if fail_cnt > 0:
        summary_parts.append(f"異常失敗 {fail_cnt} 家：{'、'.join(fail_names)}")
    if skip_cnt > 0:
        summary_parts.append(f"略過海外 IP 阻擋 {skip_cnt} 家：{'、'.join(skip_names)}")
    prov_summary_text = "；".join(summary_parts)

    providers_summary = {
        "total": total_p,
        "ok": ok_cnt,
        "skippedGeo": skip_cnt,
        "failed": fail_cnt,
        "skippedGeoNames": skip_names,
        "failedNames": fail_names,
        "text": prov_summary_text,
    }

    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")
    if fail_cnt > 0:
        status = worst_status(status, "critical")
        names = "、".join(f"{fp['name']}({fp['id']})" for fp in failed_list)
        issues.append(f"投信改版或抓取失敗 {fail_cnt} 家：{names}")
    if ok_cnt < MIN_OK_PROVIDERS:
        status = worst_status(status, "critical")
        issues.append(f"正常投信僅 {ok_cnt} 家（低於門檻 {MIN_OK_PROVIDERS} 家）")

    msg = "；".join(issues) if issues else f"{prov_summary_text}（共 {cnt} 檔，{ts['ageText']}）"
    chk = {
        "id": "nav_comp",
        "name": f"投信淨值組成庫 ({total_p}家)",
        "file": fname,
        "status": status,
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": ts["updatedAt"],
        "formattedUpdatedAt": ts["formattedUpdatedAt"],
        "timeSource": ts["timeSource"],
        "ageDays": ts["ageDays"],
        "ageText": ts["ageText"],
        "thresholdText": threshold_text,
        "count": cnt,
        "providersOk": ok_cnt,
        "providersSkippedGeo": skip_cnt,
        "providersFailed": fail_cnt,
        "providersTotal": total_p,
        "failedProviders": [{"key": x["id"], "name": x["name"], "error": x["note"]} for x in failed_list],
        "guardrailSummary": f"正常 {ok_cnt}/{total_p} 家（門檻 ≥{MIN_OK_PROVIDERS}）",
        "message": msg,
    }
    return chk, providers_summary, providers_detail


def check_financial_reservoir_db(root: Path, now_tw: dt.datetime) -> Dict[str, Any]:
    fname = "etf_financial_reservoir_db.json"
    threshold_text = "逾 200 天提醒"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("reservoir", "半年報資本利得水庫庫", fname, size, threshold_text, err or "讀取失敗")

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    total_recs = sum(len(v.get("records", [])) for v in items.values() if isinstance(v, dict))
    ts = resolve_file_timestamp(data, path, now_tw)
    # 半年報逾 200 天僅給 warn 提醒（不觸發紅燈 critical）
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=200, crit_days=None)

    issues: List[str] = []
    status = f_status
    if f_status == "warn":
        issues.append(f"半年報已 {ts['ageDays']} 天未更新（逾 200 天，建議安排抓取最新 MOPS 財報）")
    elif f_status == "critical":
        issues.append(f_msg)
    if cnt < MIN_COUNT_FLOORS[fname]:
        status = worst_status(status, "critical")
        issues.append(f"檔數異常驟降（{cnt} < {MIN_COUNT_FLOORS[fname]}）")

    msg = "；".join(issues) if issues else f"正常（{cnt} 檔／{total_recs:,} 期財報水庫，{ts['ageText']}）"
    return {
        "id": "reservoir",
        "name": "半年報資本利得水庫庫",
        "file": fname,
        "status": status,
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": ts["updatedAt"],
        "formattedUpdatedAt": ts["formattedUpdatedAt"],
        "timeSource": ts["timeSource"],
        "ageDays": ts["ageDays"],
        "ageText": ts["ageText"],
        "thresholdText": threshold_text,
        "count": cnt,
        "records": total_recs,
        "guardrailSummary": f"{cnt} 檔（audit_diff=$0）",
        "message": msg,
    }


def build_repair_prompt(
    overall: str,
    formatted_checked_at: str,
    checks: List[Dict[str, Any]],
    providers_summary: Dict[str, Any],
) -> str:
    if overall == "ok":
        return f"[{formatted_checked_at}] FlowSystem 7 份核心 ETF 資料庫全數綠燈正常（{providers_summary.get('text', '')}），目前無須進廠維修。"

    lines = [
        f"FlowSystem 自動資料健康體檢於 {formatted_checked_at} 偵測到【{'紅燈異常 (CRITICAL)' if overall == 'critical' else '黃燈提醒 (WARN)'}】，請協助排查並修復以下項目（遵守既有資料庫無損增量合併與 GitHub Actions 相容原則）：",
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
    checked_at = now_tw.strftime("%Y-%m-%d %H:%M UTC+8")
    formatted_checked_at = format_tw_datetime(now_tw)

    chk_scale = check_scale_db(ROOT_DIR, now_tw)
    chk_holdings = check_holdings_db(ROOT_DIR, now_tw)
    chk_nav_hist = check_nav_history_db(ROOT_DIR, now_tw)
    chk_div_comp = check_div_composition_db(ROOT_DIR, now_tw)
    chk_div_cal = check_div_calendar_db(ROOT_DIR, now_tw)
    chk_nav_comp, providers_summary, providers_detail = check_nav_comp_db(ROOT_DIR, now_tw)
    chk_reservoir = check_financial_reservoir_db(ROOT_DIR, now_tw)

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
        summary = f"全部 {len(checks)} 項核心資料庫健康綠燈（{providers_summary['text']}）"
    elif overall == "warn":
        summary = f"共 {warn_cnt} 項黃燈提醒（{ok_cnt}/{len(checks)} 正常；{providers_summary['text']}）"
    else:
        summary = f"偵測到 {crit_cnt} 項紅燈異常（{warn_cnt} 黃燈、{ok_cnt} 正常；{providers_summary['text']}）"

    repair_prompt = build_repair_prompt(overall, formatted_checked_at, checks, providers_summary)

    report = {
        "version": "2.0",
        "checkedAt": checked_at,
        "formattedCheckedAt": formatted_checked_at,
        "overallStatus": overall,
        "summary": summary,
        "stats": {
            "totalChecks": len(checks),
            "ok": ok_cnt,
            "warn": warn_cnt,
            "critical": crit_cnt,
            "navProvidersOk": providers_summary["ok"],
            "navProvidersSkippedGeo": providers_summary["skippedGeo"],
            "navProvidersFailed": providers_summary["failed"],
            "navProvidersTotal": providers_summary["total"],
        },
        "providersSummary": providers_summary,
        "providersDetail": providers_detail,
        "checks": checks,
        "repairPrompt": repair_prompt,
    }

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT_DIR / out_path
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    icon = {"ok": "OK", "warn": "WARN", "critical": "CRITICAL"}[overall]
    print(f"[HEALTH:{icon}] {formatted_checked_at} | {summary} -> {out_path.name}")
    for c in checks:
        print(f"  [{c['status'].upper():<8}] {c['file']:<34} | {c['formattedUpdatedAt']} ({c['timeSource']}, {c['ageText']}) | {c['message']}")

    if args.strict_exit and overall == "critical":
        print("[STRICT-EXIT] overallStatus=critical -> exiting with code 1 to trigger CI alert.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
