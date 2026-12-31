#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_data_health.py — FlowSystem 全自動核心 ETF 資料健康體檢腳本 (v3.2)

功能：
1. 掃描並檢核 7 份核心 ETF JSON 資料庫：
   - etf_scale_db.json
   - etf_holdings_db.json
   - etf_nav_history.json
   - etf_div_composition_db.json
   - etf_div_calendar.json
   - etf_nav_comp_db.json
   - etf_financial_reservoir_db.json
2. 精確台灣時間（UTC+8）與真實排程倒數：
   - 優先擷取 JSON 內建 updatedAt / generatedAt / timestamp（若含精確時分則標註「資料內建」）；
   - 若 JSON 僅有日期 YYYY-MM-DD，於實際檔案修改日期吻合時取 mtime 精確時分（標註「檔案時間」），絕不捏造假時分。
   - 讀取 .github/workflows/update-etf-data.yml 真實 cron 排程並換算 UTC+8，為 7 大核心資料庫輸出：
     scheduleType / scheduleDetail / nextExpectedAt / nextExpectedFormatted / staleThresholdDays。
3. 23 家投信狀態明細 ＋ 每檔 ETF × 7 大資料庫亮燈矩陣：
   - 動態計算 providersSummary（total / ok / skippedGeo / failed），無硬編碼分母。
   - 整合 7 份資料庫歸屬至全部 23 家投信，於 providersDetail 中為每家投信提供輕量 etfRows
     （code / name / okCount / flags，7 碼分別對應：規模 / 成分 / 淨值 / 組成 / 日曆 / 平準 / 財報；
      G=綠燈正常、_=灰未收錄或不適用、R=紅燈異常）與 totalCatalogCount 總覆蓋統計。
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
from typing import Any, Dict, List, Optional, Set, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TW_TZ = dt.timezone(dt.timedelta(hours=8))
UTC_TZ = dt.timezone.utc
ROOT_DIR = Path(__file__).resolve().parent.parent
WORKFLOW_PATH = ROOT_DIR / ".github" / "workflows" / "update-etf-data.yml"
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# 已知雲端 runner（海外 IP）封鎖清單，不列入紅燈改版誤報
CLOUD_GEO_EXCLUDED_PROVIDERS = {"firstbank", "hnitc"}
MIN_OK_PROVIDERS = 19

# 已下市／下櫃清算 ETF 基準清單（會與 etf_nav_comp_db.json 內 delisted 欄位自動合併）
DEFAULT_DELISTED_ETFS: Dict[str, Dict[str, str]] = {
    "00986B": {"date": "2026-12-18", "name": "FT金融債10+"},
    "00790B": {"date": "2025-04-16", "name": "復華次順位金融債"},
}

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

# 7 顆膠囊燈號與 7 大核心資料庫 1 對 1 校準定義（與前端 100% 同步）
ETF_FLAG_LEGEND = [
    {"key": "scale",        "label": "規模", "fullName": "規模庫（全市場 ETF 規模）",            "file": "etf_scale_db.json"},
    {"key": "holdings",     "label": "成分", "fullName": "成分庫（ETF 成分股穿透）",             "file": "etf_holdings_db.json"},
    {"key": "nav_history",  "label": "淨值", "fullName": "淨值庫（逐日淨值與折溢價）",            "file": "etf_nav_history.json"},
    {"key": "div_comp",     "label": "息組", "fullName": "息組庫（歷次配息組成 54C/76W）",       "file": "etf_div_composition_db.json"},
    {"key": "div_calendar", "label": "日曆", "fullName": "日曆庫（全市場除息與發放日曆）",        "file": "etf_div_calendar.json"},
    {"key": "nav_comp",     "label": "平準", "fullName": "平準庫（每日平準金 B/C · 23 家投信）", "file": "etf_nav_comp_db.json"},
    {"key": "reservoir",    "label": "財報", "fullName": "財報庫（半年報資本利得水庫）",          "file": "etf_financial_reservoir_db.json"},
]
SHORT_LABEL_BY_ID = {x["key"]: x["label"] for x in ETF_FLAG_LEGEND}
STORAGE_WARN_THRESHOLD_MB = 8

# 23 家投信中文名稱關鍵字歸屬規則（用於非 nav_comp 標的之投信歸屬）
PROVIDER_NAME_RULES: List[Tuple[str, List[str]]] = [
    ("yuanta", ["元大"]),
    ("cathay", ["國泰"]),
    ("fubon", ["富邦"]),
    ("capital", ["群益"]),
    ("ctbc", ["中信", "中國信託"]),
    ("kgi", ["凱基"]),
    ("fhtrust", ["復華"]),
    ("ezmoney", ["統一"]),
    ("taishin", ["台新", "新光"]),
    ("sinopac", ["永豐"]),
    ("nomura", ["野村"]),
    ("mega", ["兆豐"]),
    ("uob", ["大華"]),
    ("ftft", ["FT", "富蘭克林", "華美"]),
    ("esunam", ["玉山", "保德信", "PGIM"]),
    ("firstbank", ["第一金"]),
    ("union", ["聯邦"]),
    ("allianz", ["安聯"]),
    ("blackrock", ["貝萊德"]),
    ("abfunds", ["聯博"]),
    ("hnitc", ["華南永昌", "華南"]),
    ("jpmorgan", ["摩根"]),
    ("schroders", ["施羅德"]),
]

DEFAULT_WORKFLOW_CRONS = [
    "17 8 * * 1-5",
    "23 13 * * 1-5",
    "7 1 * * 6",
    "37 1 15 * *",
]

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


# ==================== GitHub Actions Cron 解析與下次預計時間計算 ====================

def read_workflow_crons(workflow_path: Path) -> List[str]:
    if not workflow_path.exists():
        return list(DEFAULT_WORKFLOW_CRONS)
    try:
        text = workflow_path.read_text(encoding="utf-8")
        found = re.findall(r"^\s*-\s*cron:\s*['\"]([^'\"]+)['\"]", text, flags=re.MULTILINE)
        return found if found else list(DEFAULT_WORKFLOW_CRONS)
    except Exception:
        return list(DEFAULT_WORKFLOW_CRONS)


def _expand_cron_field(field: str, min_v: int, max_v: int, is_dow: bool = False) -> Set[int]:
    field = field.strip()
    if field == "*":
        return set(range(min_v, max_v + 1))
    out: Set[int] = set()
    for part in field.split(","):
        part = part.strip()
        if not part:
            continue
        step = 1
        if "/" in part:
            base, step_s = part.split("/", 1)
            step = max(1, int(step_s))
        else:
            base = part
        if base == "*":
            lo, hi = min_v, max_v
        elif "-" in base:
            a, b = base.split("-", 1)
            lo, hi = int(a), int(b)
        else:
            lo = hi = int(base)
        for v in range(lo, hi + 1, step):
            if is_dow and v == 7:
                v = 0
            if min_v <= v <= max_v:
                out.add(v)
    return out


def next_cron_run_tw(cron_expr: str, now_tw: dt.datetime) -> Optional[dt.datetime]:
    """Compute the earliest UTC cron execution strictly after now_tw, returned in UTC+8."""
    parts = cron_expr.strip().split()
    if len(parts) != 5:
        return None
    f_min, f_hour, f_dom, f_mon, f_dow = parts
    try:
        mins = sorted(_expand_cron_field(f_min, 0, 59))
        hours = sorted(_expand_cron_field(f_hour, 0, 23))
        doms = _expand_cron_field(f_dom, 1, 31)
        mons = _expand_cron_field(f_mon, 1, 12)
        dows = _expand_cron_field(f_dow, 0, 6, is_dow=True)
    except Exception:
        return None
    if not mins or not hours or not mons:
        return None

    dom_wild = f_dom.strip() == "*"
    dow_wild = f_dow.strip() == "*"
    now_utc = now_tw.astimezone(UTC_TZ)
    base_date = now_utc.date()

    for offset in range(0, 400):
        cand_date = base_date + dt.timedelta(days=offset)
        if cand_date.month not in mons:
            continue
        # Python weekday(): Mon=0..Sun=6 -> cron dow: Sun=0, Mon=1..Sat=6
        cron_dow = (cand_date.weekday() + 1) % 7
        dom_ok = cand_date.day in doms
        dow_ok = cron_dow in dows
        if dom_wild and dow_wild:
            day_match = True
        elif dom_wild:
            day_match = dow_ok
        elif dow_wild:
            day_match = dom_ok
        else:
            day_match = dom_ok or dow_ok
        if not day_match:
            continue
        for hh in hours:
            for mm in mins:
                cand_utc = dt.datetime(cand_date.year, cand_date.month, cand_date.day, hh, mm, 0, tzinfo=UTC_TZ)
                if cand_utc > now_utc:
                    return cand_utc.astimezone(TW_TZ)
    return None


def earliest_next_cron_tw(cron_list: List[str], now_tw: dt.datetime) -> Optional[dt.datetime]:
    cands = [t for c in cron_list if (t := next_cron_run_tw(c, now_tw)) is not None]
    return min(cands) if cands else None


def describe_cron_tw_slot(cron_expr: str) -> str:
    parts = cron_expr.strip().split()
    if len(parts) != 5:
        return cron_expr
    mm, hh, dom, _mon, dow = parts
    try:
        utc_m = int(mm)
        utc_h = int(hh)
    except ValueError:
        return cron_expr
    tw_h = (utc_h + 8) % 24
    hhmm = f"{tw_h:02d}:{utc_m:02d}"
    if dow == "1-5" and dom == "*":
        return f"平日 {hhmm}"
    if dow == "6" and dom == "*":
        return f"週六 {hhmm}"
    if dom != "*" and dow == "*":
        return f"每月 {dom} 日 {hhmm}"
    return f"{hhmm} UTC+8"


def next_reservoir_window_tw(now_tw: dt.datetime) -> dt.datetime:
    """Next semi-annual MOPS financial report target: Mar 1 09:00 or Aug 15 09:00 (UTC+8)."""
    y = now_tw.year
    candidates = [
        dt.datetime(y, 3, 1, 9, 0, 0, tzinfo=TW_TZ),
        dt.datetime(y, 8, 15, 9, 0, 0, tzinfo=TW_TZ),
        dt.datetime(y + 1, 3, 1, 9, 0, 0, tzinfo=TW_TZ),
    ]
    for cand in candidates:
        if cand > now_tw:
            return cand
    return candidates[-1]


def build_db_schedules(workflow_crons: List[str], now_tw: dt.datetime) -> Dict[str, Dict[str, Any]]:
    """
    Map each of the 7 core DBs to its real GitHub Actions cron schedule (converted to UTC+8)
    or manual semi-annual statutory window, matching .github/workflows/update-etf-data.yml.
    """
    # Classify crons parsed from update-etf-data.yml
    weekday_crons = [c for c in workflow_crons if c.strip().endswith("1-5")]
    weekday_late = [c for c in weekday_crons if int(c.split()[1]) >= 12]
    sat_crons = [c for c in workflow_crons if c.strip().endswith("6")]
    monthly15_crons = [c for c in workflow_crons if len(c.split()) == 5 and c.split()[2] == "15" and c.split()[4] == "*"]
    monthly3_crons = [c for c in workflow_crons if len(c.split()) == 5 and c.split()[2] == "3" and c.split()[4] == "*"]

    if not weekday_crons:
        weekday_crons = ["17 8 * * 1-5", "23 13 * * 1-5"]
    if not weekday_late:
        weekday_late = ["23 13 * * 1-5"]
    if not sat_crons:
        sat_crons = ["7 1 * * 6"]
    if not monthly15_crons:
        monthly15_crons = ["37 1 15 * *"]
    if not monthly3_crons:
        monthly3_crons = ["30 1 3 * *"]

    def pack_cron_meta(
        schedule_type: str,
        crons: List[str],
        detail_suffix: str,
        stale_days: int,
        stale_note: Optional[str] = None,
    ) -> Dict[str, Any]:
        nxt = earliest_next_cron_tw(crons, now_tw)
        slots_str = "、".join(describe_cron_tw_slot(c) for c in crons)
        detail = f"依 GitHub Actions 排程（{slots_str} UTC+8{detail_suffix}）"
        return {
            "scheduleType": schedule_type,
            "scheduleDetail": detail,
            "nextExpectedAt": nxt.isoformat() if nxt else "",
            "nextExpectedFormatted": format_tw_datetime(nxt) if nxt else "待排程計算",
            "staleThresholdDays": stale_days,
            "thresholdText": stale_note or f"斷更警報紅線：{stale_days} 天",
        }

    res_next = next_reservoir_window_tw(now_tw)
    return {
        "scale": pack_cron_meta(
            "平日＋週六 自動（月規模同步）",
            weekday_crons + sat_crons,
            "；上游月規模於每月上旬更新時自動同步",
            45,
        ),
        "holdings": pack_cron_meta(
            "每週六 自動（全市場成分股）",
            sat_crons + monthly15_crons,
            "；週六全市場成分股、15 日更新費用率",
            28,
        ),
        "nav_history": pack_cron_meta(
            "每個交易日 自動",
            weekday_crons + sat_crons,
            "；盤後折溢價日序列",
            5,
        ),
        "div_comp": pack_cron_meta(
            "每週六＋每月15日 自動",
            sat_crons + monthly15_crons,
            "；54C/76W 配息組成增量補抓",
            35,
        ),
        "div_calendar": pack_cron_meta(
            "每個交易日 自動",
            weekday_late + sat_crons + monthly15_crons,
            "；全市場除息／發放日公告",
            5,
        ),
        "nav_comp": pack_cron_meta(
            "每個交易日 自動",
            weekday_late + sat_crons + monthly15_crons,
            "；23 家投信淨值組成",
            5,
        ),
        "reservoir": {
            "scheduleType": "每半年 本機手動",
            "scheduleDetail": "每年 3 月初（H2 年報）／8 月中下旬（H1 半年報）本機手動抓取 MOPS 財報",
            "nextExpectedAt": res_next.isoformat(),
            "nextExpectedFormatted": format_tw_datetime(res_next),
            "staleThresholdDays": 200,
            "thresholdText": "斷更提醒門檻：200 天（黃燈）",
        },
        "utility_rates": pack_cron_meta(
            "每月 3 日 09:30 自動",
            monthly3_crons,
            "；能源署 22 縣市桶裝瓦斯＋中油天然氣牌價更新與台電／台水／北水官網指紋偵測",
            45,
        ),
    }


def apply_schedule_meta(chk: Dict[str, Any], sched: Dict[str, Any]) -> Dict[str, Any]:
    chk["scheduleType"] = sched["scheduleType"]
    chk["scheduleDetail"] = sched["scheduleDetail"]
    chk["nextExpectedAt"] = sched["nextExpectedAt"]
    chk["nextExpectedFormatted"] = sched["nextExpectedFormatted"]
    chk["staleThresholdDays"] = sched["staleThresholdDays"]
    chk["thresholdText"] = sched["thresholdText"]
    return chk


# ==================== 時間與檔案解析 ====================

def parse_timestamp_string(raw: Any) -> Tuple[Optional[dt.datetime], Optional[dt.date], bool]:
    """Parse raw timestamp string -> (datetime_tw_or_none, date_or_none, has_time)."""
    s = str(raw or "").strip()
    if not s:
        return None, None, False

    m_iso = re.match(
        r"^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$",
        s,
    )
    if m_iso:
        y, mo, da, hh, mm = (
            int(m_iso.group(1)),
            int(m_iso.group(2)),
            int(m_iso.group(3)),
            int(m_iso.group(4)),
            int(m_iso.group(5)),
        )
        ss = int(m_iso.group(6) or 0)
        tz_raw = m_iso.group(7)
        try:
            if tz_raw == "Z":
                tz = UTC_TZ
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
      1) JSON updatedAt / generatedAt / timestamp with explicit HH:MM -> timeSource='資料內建'
      2) JSON date-only YYYY-MM-DD + filesystem mtime matching that same date -> timeSource='檔案時間'
      3) JSON date-only YYYY-MM-DD (when mtime date differs) -> date-only, timeSource='資料內建'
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
        "shortLabel": SHORT_LABEL_BY_ID.get(cid, cid),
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


# ==================== 7 大核心資料庫逐項體檢（同時回傳逐檔覆蓋／異常集合） ====================

def check_scale_db(root: Path, now_tw: dt.datetime) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    fname = "etf_scale_db.json"
    threshold_text = "斷更警報紅線：45 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("scale", "規模庫（全市場 ETF 規模）", fname, size, threshold_text, err or "讀取失敗"), {
            "codes": set(), "bad": set(), "names": {}
        }

    cat = data.get("catalog") or {}
    months = data.get("months") or {}
    cnt = len(cat) if isinstance(cat, dict) else 0
    m_cnt = len(months) if isinstance(months, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=38, crit_days=45)

    names: Dict[str, str] = {}
    if isinstance(cat, dict):
        for code, info in cat.items():
            if isinstance(info, dict) and info.get("name"):
                names[str(code)] = str(info["name"]).strip()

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
    chk = {
        "id": "scale",
        "shortLabel": "規模",
        "name": "規模庫（全市場 ETF 規模）",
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
    cov = {"codes": set(cat.keys()) if isinstance(cat, dict) else set(), "bad": set(), "names": names}
    return chk, cov


def check_holdings_db(root: Path, now_tw: dt.datetime) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    fname = "etf_holdings_db.json"
    threshold_text = "斷更警報紅線：28 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("holdings", "成分庫（ETF 成分股穿透）", fname, size, threshold_text, err or "讀取失敗"), {
            "codes": set(), "bad": set(), "names": {}
        }

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=14, crit_days=28)

    total_rows = 0
    empty_codes: List[str] = []
    over_codes: List[str] = []
    bad_w_codes: List[str] = []
    bad_set: Set[str] = set()
    bad_reasons: Dict[str, str] = {}
    for code, obj in items.items():
        hs = obj.get("holdings") if isinstance(obj, dict) else None
        if not isinstance(hs, list) or len(hs) == 0:
            empty_codes.append(code)
            bad_set.add(code)
            bad_reasons[code] = "成分股陣列為空（0 檔成分股）"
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
        reasons_c: List[str] = []
        if bad_w:
            bad_w_codes.append(code)
            bad_set.add(code)
            reasons_c.append("成分股權重含非法數值（≤0 或 >100%）")
        if tot_w > 105.0:
            over_codes.append(f"{code}({tot_w:.1f}%)")
            bad_set.add(code)
            reasons_c.append(f"成分股權重總和超標（{tot_w:.1f}% > 105%）")
        if reasons_c:
            bad_reasons[code] = "；".join(reasons_c)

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
    chk = {
        "id": "holdings",
        "shortLabel": "成分",
        "name": "成分庫（ETF 成分股穿透）",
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
    cov = {"codes": set(items.keys()) if isinstance(items, dict) else set(), "bad": bad_set, "badReasons": bad_reasons, "names": {}}
    return chk, cov


def check_nav_history_db(root: Path, now_tw: dt.datetime) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    fname = "etf_nav_history.json"
    threshold_text = "斷更警報紅線：5 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("nav_history", "淨值庫（逐日淨值與折溢價）", fname, size, threshold_text, err or "讀取失敗"), {
            "codes": set(), "bad": set(), "names": {}
        }

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    total_pts = 0
    valid_codes: Set[str] = set()
    if isinstance(items, dict):
        for code, v in items.items():
            if isinstance(v, list) and len(v) > 0:
                total_pts += len(v)
                valid_codes.add(code)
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
    chk = {
        "id": "nav_history",
        "shortLabel": "淨值",
        "name": "淨值庫（逐日淨值與折溢價）",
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
    cov = {"codes": valid_codes, "bad": set(), "names": {}}
    return chk, cov


def check_div_composition_db(root: Path, now_tw: dt.datetime) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    fname = "etf_div_composition_db.json"
    threshold_text = "斷更警報紅線：35 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("div_comp", "息組庫（歷次配息組成 54C/76W）", fname, size, threshold_text, err or "讀取失敗"), {
            "codes": set(), "bad": set(), "names": {}
        }

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=14, crit_days=35)

    total_recs = 0
    bad_recs: List[str] = []
    bad_set: Set[str] = set()
    bad_reasons: Dict[str, str] = {}
    for code, rows in items.items():
        if not isinstance(rows, list) or len(rows) == 0:
            bad_recs.append(f"{code}(空)")
            bad_set.add(code)
            bad_reasons[code] = "配息組成紀錄為空陣列"
            continue
        code_errs: List[str] = []
        for r in rows:
            total_recs += 1
            amt = r.get("amt", 0)
            ex_d = r.get("exDate") or "未知日期"
            vals = [r.get("p54c", 0), r.get("pEq", 0), r.get("pCap", 0), r.get("pOther", 0)]
            if not isinstance(amt, (int, float)) or amt <= 0 or any(not isinstance(v, (int, float)) or v < 0 or v > 100.01 for v in vals):
                bad_recs.append(f"{code}@{ex_d}")
                bad_set.add(code)
                code_errs.append(f"{ex_d} 金額或比例數值異常")
                continue
            s = sum(vals)
            if s < 95.0 or s > 105.0:
                bad_recs.append(f"{code}@{ex_d}({s:.1f}%)")
                bad_set.add(code)
                code_errs.append(f"{ex_d} 組成加總 {s:.1f}% 偏離 95%~105%")
        if code_errs:
            bad_reasons[code] = "；".join(code_errs[:2]) + (f"（共 {len(code_errs)} 筆）" if len(code_errs) > 2 else "")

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
    chk = {
        "id": "div_comp",
        "shortLabel": "息組",
        "name": "息組庫（歷次配息組成 54C/76W）",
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
    cov = {"codes": set(items.keys()) if isinstance(items, dict) else set(), "bad": bad_set, "badReasons": bad_reasons, "names": {}}
    return chk, cov


def check_div_calendar_db(root: Path, now_tw: dt.datetime) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    fname = "etf_div_calendar.json"
    threshold_text = "斷更警報紅線：5 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("div_calendar", "日曆庫（全市場除息與發放日曆）", fname, size, threshold_text, err or "讀取失敗"), {
            "codes": set(), "bad": set(), "names": {}
        }

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=None, crit_days=5)

    cutoff_180 = (now_tw.date() - dt.timedelta(days=180)).isoformat()
    total_evs = 0
    bad_evs: List[str] = []
    missing_pay_180: List[str] = []
    bad_set: Set[str] = set()
    bad_reasons: Dict[str, str] = {}
    valid_codes: Set[str] = set()
    names: Dict[str, str] = {}

    for code, node in items.items():
        if isinstance(node, dict) and node.get("name"):
            names[str(code)] = str(node["name"]).strip()
        evs = node.get("events", []) if isinstance(node, dict) else (node if isinstance(node, list) else [])
        if evs:
            valid_codes.add(code)
        code_errs: List[str] = []
        for ev in evs:
            total_evs += 1
            ex = str(ev.get("ex") or "")
            pay = str(ev.get("pay") or "")
            div = ev.get("div")
            pend = bool(ev.get("pending"))
            if not ISO_DATE_RE.match(ex):
                bad_evs.append(f"{code}(bad ex={ex})")
                bad_set.add(code)
                code_errs.append(f"除息日格式異常({ex})")
                continue
            if pay and (not ISO_DATE_RE.match(pay) or ex > pay):
                bad_evs.append(f"{code}@{ex}(bad pay={pay})")
                bad_set.add(code)
                code_errs.append(f"{ex} 發放日異常({pay})")
            if not pend and (not isinstance(div, (int, float)) or div <= 0):
                bad_evs.append(f"{code}@{ex}(bad div={div})")
                bad_set.add(code)
                code_errs.append(f"{ex} 配息金額異常({div})")
            if not pay and ex >= cutoff_180:
                missing_pay_180.append(f"{code}@{ex}")
                bad_set.add(code)
                code_errs.append(f"近半年除息({ex})缺發放日 payDate")
        if code_errs:
            bad_reasons[code] = "；".join(code_errs[:2]) + (f"（共 {len(code_errs)} 筆）" if len(code_errs) > 2 else "")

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
    chk = {
        "id": "div_calendar",
        "shortLabel": "日曆",
        "name": "日曆庫（全市場除息與發放日曆）",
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
    cov = {"codes": valid_codes, "bad": bad_set, "badReasons": bad_reasons, "names": names}
    return chk, cov


def check_nav_comp_db(root: Path, now_tw: dt.datetime) -> Tuple[Dict[str, Any], Dict[str, Any], List[Dict[str, Any]], Dict[str, Any]]:
    fname = "etf_nav_comp_db.json"
    threshold_text = "斷更警報紅線：5 天"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        empty_summary = {"total": 0, "ok": 0, "skippedGeo": 0, "failed": 0, "skippedGeoNames": [], "failedNames": [], "text": "無法讀取投信清單"}
        chk = build_error_check("nav_comp", "平準庫（每日平準金 B/C · 23 家投信）", fname, size, threshold_text, err or "讀取失敗")
        chk["providersOk"] = 0
        chk["providersTotal"] = 0
        chk["failedProviders"] = []
        return chk, empty_summary, [], {"codes": set(), "bad": set(), "names": {}, "providersByCode": {}}

    items = data.get("items") or {}
    providers = data.get("providers") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    ts = resolve_file_timestamp(data, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=None, crit_days=5)

    item_counts_by_prov: Dict[str, int] = {}
    item_latest_date_by_prov: Dict[str, str] = {}
    providers_by_code: Dict[str, str] = {}
    names: Dict[str, str] = {}
    bad_set: Set[str] = set()
    bad_reasons: Dict[str, str] = {}
    valid_codes: Set[str] = set()
    today_tw = now_tw.date()

    delisted_map: Dict[str, Dict[str, str]] = {k: dict(v) for k, v in DEFAULT_DELISTED_ETFS.items()}
    raw_dl = data.get("delisted")
    if isinstance(raw_dl, dict):
        for dl_code, dl_val in raw_dl.items():
            c_up = str(dl_code or "").strip().upper()
            if not c_up:
                continue
            if isinstance(dl_val, str):
                delisted_map[c_up] = {"date": dl_val, "name": delisted_map.get(c_up, {}).get("name", "")}
            elif isinstance(dl_val, dict):
                delisted_map[c_up] = {
                    "date": str(dl_val.get("date") or dl_val.get("delistedDate") or delisted_map.get(c_up, {}).get("date", "")),
                    "name": str(dl_val.get("name") or delisted_map.get(c_up, {}).get("name", "")),
                }

    for code, it in items.items():
        if not isinstance(it, dict):
            continue
        valid_codes.add(code)
        pk = str(it.get("provider") or "").strip()
        d_str = str(it.get("date") or "").strip()
        is_dl = bool(it.get("delisted")) or (code in delisted_map)
        if is_dl:
            dl_prev = delisted_map.get(code, {})
            delisted_map[code] = {
                "date": str(it.get("delistedDate") or dl_prev.get("date") or ""),
                "name": str(it.get("name") or dl_prev.get("name") or ""),
            }
        if pk:
            providers_by_code[code] = pk
            if not is_dl:
                item_counts_by_prov[pk] = item_counts_by_prov.get(pk, 0) + 1
                if d_str and d_str > item_latest_date_by_prov.get(pk, ""):
                    item_latest_date_by_prov[pk] = d_str
        if it.get("name"):
            names[code] = str(it["name"]).strip()

        if is_dl:
            continue

        item_errs: List[str] = []
        nav_val = it.get("nav")
        if not isinstance(nav_val, (int, float)) or nav_val <= 0:
            missing_f = [k for k in ("face", "incomeBuf", "capBuf") if it.get(k) is None]
            extra_f = f"（同步缺 {'/'.join(missing_f)}）" if missing_f else ""
            item_errs.append(f"淨值 nav 為空或無效{extra_f}")

        if not ISO_DATE_RE.match(d_str):
            item_errs.append(f"資料日期格式異常({d_str or '空'})")
        elif not bool(it.get("delisted")):
            try:
                d_obj = dt.date.fromisoformat(d_str)
                age_d = (today_tw - d_obj).days
                if age_d > 10:
                    item_errs.append(f"資料日期 {d_str} 已逾 {age_d} 天未更新")
            except ValueError:
                item_errs.append(f"資料日期無法解析({d_str})")

        if item_errs:
            bad_set.add(code)
            src_tag = str(it.get("source") or "").strip()
            meta_tail = f"［日期 {d_str or '—'}" + (f"・來源 {src_tag}" if src_tag else "") + "］"
            bad_reasons[code] = "；".join(item_errs) + meta_tail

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
            entry = {
                "id": pkey,
                "name": pname,
                "status": "ok",
                "etfCount": etf_cnt,
                "lastUpdated": fmt_upd,
                "rawUpdatedAt": raw_upd,
                "note": "正常抓取完成",
            }
            ok_list.append(entry)
        elif pkey in CLOUD_GEO_EXCLUDED_PROVIDERS:
            short_err = perr[:90] + ("…" if len(perr) > 90 else "") if perr else "雲端海外 IP 遭網站阻擋，已保留舊資料"
            entry = {
                "id": pkey,
                "name": pname,
                "status": "skipped_geo",
                "etfCount": etf_cnt,
                "lastUpdated": fmt_upd,
                "rawUpdatedAt": raw_upd,
                "note": f"已知海外 IP 阻擋略過（不計紅燈）：{short_err}",
            }
            skipped_geo_list.append(entry)
        else:
            entry = {
                "id": pkey,
                "name": pname,
                "status": "failed",
                "etfCount": etf_cnt,
                "lastUpdated": fmt_upd,
                "rawUpdatedAt": raw_upd,
                "note": perr[:140] if perr else "官網可能改版或抓取失敗（status != ok）",
            }
            failed_list.append(entry)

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
        names_err = "、".join(f"{fp['name']}({fp['id']})" for fp in failed_list)
        issues.append(f"投信改版或抓取失敗 {fail_cnt} 家：{names_err}")
    if ok_cnt < MIN_OK_PROVIDERS:
        status = worst_status(status, "critical")
        issues.append(f"正常投信僅 {ok_cnt} 家（低於門檻 {MIN_OK_PROVIDERS} 家）")

    msg = "；".join(issues) if issues else f"{prov_summary_text}（共 {cnt} 檔，{ts['ageText']}）"
    chk = {
        "id": "nav_comp",
        "shortLabel": "平準",
        "name": f"平準庫（每日平準金 B/C · {total_p} 家投信）",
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
    cov = {"codes": valid_codes, "bad": bad_set, "badReasons": bad_reasons, "names": names, "providersByCode": providers_by_code, "delistedMap": delisted_map}
    return chk, providers_summary, providers_detail, cov


def check_financial_reservoir_db(root: Path, now_tw: dt.datetime) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    fname = "etf_financial_reservoir_db.json"
    threshold_text = "斷更提醒門檻：200 天（黃燈）"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        return build_error_check("reservoir", "財報庫（半年報資本利得水庫）", fname, size, threshold_text, err or "讀取失敗"), {
            "codes": set(), "bad": set(), "names": {}
        }

    items = data.get("items") or {}
    cnt = len(items) if isinstance(items, dict) else 0
    total_recs = 0
    valid_codes: Set[str] = set()
    names: Dict[str, str] = {}
    if isinstance(items, dict):
        for code, v in items.items():
            if not isinstance(v, dict):
                continue
            if v.get("name"):
                names[str(code)] = str(v["name"]).strip()
            recs = v.get("records", [])
            if isinstance(recs, list) and len(recs) > 0:
                total_recs += len(recs)
                valid_codes.add(code)

    ts = resolve_file_timestamp(data, path, now_tw)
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
    chk = {
        "id": "reservoir",
        "shortLabel": "財報",
        "name": "財報庫（半年報資本利得水庫）",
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
    cov = {"codes": valid_codes, "bad": set(), "names": names}
    return chk, cov


def check_utility_rates_db(root: Path, now_tw: dt.datetime, sched: Dict[str, Any]) -> Dict[str, Any]:
    fname = "utility_rates_db.json"
    path = root / fname
    data, size, err = load_json_safe(path)
    if err or not data:
        res = {
            "file": fname,
            "name": "民生公用事業費率庫（水／電／瓦斯）",
            "status": "critical",
            "fileSizeBytes": size,
            "fileSizeText": format_file_size(size),
            "updatedAt": "",
            "formattedUpdatedAt": "無有效時間",
            "timeSource": "未知",
            "ageDays": None,
            "ageText": "無法計算",
            "activeVersions": {},
            "lpgCountyCount": 0,
            "lpgCountyTotal": 22,
            "lpgNationwideAvg": None,
            "ngReferencePerDeg": None,
            "changeAlerts": {},
            "reviewNeededItems": [],
            "hasReviewNeeded": False,
            "reviewPrompt": f"FlowSystem 偵測到 {fname} 讀取異常：{err or '檔案不存在'}，請協助檢查並執行 python scripts/update_utility_rates.py 修復。",
            "message": err or "檔案讀取失敗",
        }
        return apply_schedule_meta(res, sched)

    meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
    ts_wrap = {"updatedAt": meta.get("updatedAt") or data.get("updatedAt") or ""}
    ts = resolve_file_timestamp(ts_wrap, path, now_tw)
    f_status, f_msg = evaluate_freshness(ts["ageDays"], ts["ageText"], warn_days=38, crit_days=45)

    elec_list = data.get("electricity") if isinstance(data.get("electricity"), list) else []
    water_node = data.get("water") if isinstance(data.get("water"), dict) else {}
    twc_list = water_node.get("twc") if isinstance(water_node.get("twc"), list) else []
    twd_list = water_node.get("twd") if isinstance(water_node.get("twd"), list) else []
    gas_node = data.get("gas") if isinstance(data.get("gas"), dict) else {}
    ng_node = gas_node.get("natural") if isinstance(gas_node.get("natural"), dict) else {}
    lpg_node = gas_node.get("lpg") if isinstance(gas_node.get("lpg"), dict) else {}
    counties = lpg_node.get("counties") if isinstance(lpg_node.get("counties"), dict) else {}
    lpg_cnt = len(counties)
    lpg_avg = lpg_node.get("nationwideAvg")
    ng_ref = ng_node.get("referencePerDeg")

    elec_cur = elec_list[-1] if elec_list else {}
    twc_cur = twc_list[-1] if twc_list else {}
    twd_cur = twd_list[-1] if twd_list else {}

    active_versions = {
        "electricity": f"{elec_cur.get('versionId', '—')} ({elec_cur.get('effectiveFrom', '—')})",
        "waterTwc": f"{twc_cur.get('versionId', '—')} ({twc_cur.get('effectiveFrom', '—')})",
        "waterTwd": f"{twd_cur.get('versionId', '—')} ({twd_cur.get('effectiveFrom', '—')})",
        "gasNatural": f"{ng_ref} 元/度 ({ng_node.get('effectiveFrom', '—')})",
        "lpgDataMonth": str(lpg_node.get("dataMonth") or "—"),
    }

    change_alerts = data.get("changeAlerts") if isinstance(data.get("changeAlerts"), dict) else {}
    review_items: List[Dict[str, str]] = []
    label_map = {"taipower": "台電電價表", "waterTwc": "台灣自來水公司費率", "waterTwd": "臺北自來水事業處費率"}
    for k, a in change_alerts.items():
        if isinstance(a, dict) and str(a.get("status") or "").lower() == "review_needed":
            review_items.append({
                "key": k,
                "label": label_map.get(k, k),
                "detectedAt": str(a.get("detectedAt") or ""),
                "detail": str(a.get("detail") or "偵測到官網費率異動"),
            })

    has_review = len(review_items) > 0
    issues: List[str] = []
    status = f_status
    if f_status != "ok":
        issues.append(f_msg)
    if not elec_list or not twc_list or not twd_list:
        status = worst_status(status, "critical")
        issues.append("水電費率版本陣列不完整")
    if lpg_cnt < 20:
        status = worst_status(status, "warn")
        issues.append(f"桶裝瓦斯僅收錄 {lpg_cnt}/22 縣市")
    if has_review:
        status = worst_status(status, "warn")
        rev_names = "、".join(x["label"] for x in review_items)
        issues.append(f"偵測到官方費率頁面改版待核對：{rev_names}")

    if has_review:
        rev_lines = "\n".join(f"- {x['label']} ({x['key']})：{x['detail']}" for x in review_items)
        review_prompt = (
            f"FlowSystem 公用事業費率監控於 {format_tw_datetime(now_tw)} 偵測到官方費率異動（review_needed），請協助核對官方最新公告並新增版本至 utility_rates_db.json：\n\n"
            f"{rev_lines}\n\n"
            "【處理規範】\n"
            "1. 保留 utility_rates_db.json 所有歷史版本（歷史帳單須鎖定當時費率），僅以新增版本物件（填妥 effectiveFrom / tiersMonthly / sourceFingerprint）方式追加生效。\n"
            "2. 核對完成後重跑 python scripts/update_utility_rates.py 與 python scripts/check_data_health.py --strict-exit 確認轉回綠燈 ok。"
        )
    else:
        review_prompt = (
            f"[{format_tw_datetime(now_tw)}] FlowSystem 公用事業費率庫（utility_rates_db.json）全項正常："
            f"台電 {active_versions['electricity']}、台水 {active_versions['waterTwc']}、北水 {active_versions['waterTwd']}、"
            f"天然氣參考 {ng_ref} 元/度、桶裝瓦斯 {active_versions['lpgDataMonth']}（{lpg_cnt}/22 縣市，全國均價 ${lpg_avg}/桶）。"
        )

    msg = "；".join(issues) if issues else (
        f"正常（台電 {elec_cur.get('versionId','—')}｜桶裝瓦斯 {active_versions['lpgDataMonth']} {lpg_cnt}/22 縣市均價 ${lpg_avg}｜天然氣參考 {ng_ref} 元/度，{ts['ageText']}）"
    )
    res = {
        "file": fname,
        "name": "民生公用事業費率庫（水／電／瓦斯）",
        "status": status,
        "fileSizeBytes": size,
        "fileSizeText": format_file_size(size),
        "updatedAt": ts["updatedAt"],
        "formattedUpdatedAt": ts["formattedUpdatedAt"],
        "timeSource": ts["timeSource"],
        "ageDays": ts["ageDays"],
        "ageText": ts["ageText"],
        "activeVersions": active_versions,
        "lpgCountyCount": lpg_cnt,
        "lpgCountyTotal": 22,
        "lpgNationwideAvg": lpg_avg,
        "ngReferencePerDeg": ng_ref,
        "changeAlerts": change_alerts,
        "reviewNeededItems": review_items,
        "hasReviewNeeded": has_review,
        "reviewPrompt": review_prompt,
        "message": msg,
    }
    return apply_schedule_meta(res, sched)


# ==================== 23 家投信 × 每檔 ETF 7 大資料庫亮燈矩陣 ====================

def attach_provider_etf_matrix(
    providers_detail: List[Dict[str, Any]],
    cov_map: Dict[str, Dict[str, Any]],
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Build per-provider ETF 7-DB light matrix and attach lightweight etfRows + totalCatalogCount
    directly onto each entry in providers_detail. Also returns (redAlerts, delistedList).
    Flags order (7 chars): scale, holdings, nav_history, div_comp, div_calendar, nav_comp, reservoir
      'G' = present & healthy
      '_' = missing / not applicable
      'R' = present but failed guardrail check (with concrete redReasons per DB key)
    Delisted ETFs are tagged with delisted=True & delistedDate, excluded from active counts and redAlerts.
    """
    valid_provider_ids = {p["id"] for p in providers_detail}
    provider_names_by_id = {p["id"]: p["name"] for p in providers_detail}
    ordered_keys = [x["key"] for x in ETF_FLAG_LEGEND]
    delisted_map: Dict[str, Dict[str, str]] = cov_map["nav_comp"].get("delistedMap") or {}

    # Collect union of all ETF codes and best Chinese name (priority: scale -> nav_comp -> div_calendar -> reservoir -> delistedMap)
    all_codes: Set[str] = set(delisted_map.keys())
    for k in ordered_keys:
        all_codes |= cov_map[k]["codes"]

    name_sources = [
        cov_map["scale"]["names"],
        cov_map["nav_comp"]["names"],
        cov_map["div_calendar"]["names"],
        cov_map["reservoir"]["names"],
        {k: v.get("name", "") for k, v in delisted_map.items() if isinstance(v, dict)},
    ]
    nav_prov_by_code: Dict[str, str] = cov_map["nav_comp"].get("providersByCode") or {}

    def resolve_name(code: str) -> str:
        for src in name_sources:
            if src.get(code):
                return src[code]
        return ""

    def resolve_provider(code: str, name: str) -> Optional[str]:
        pk = nav_prov_by_code.get(code)
        if pk and pk in valid_provider_ids:
            return pk
        if name:
            for pid, keywords in PROVIDER_NAME_RULES:
                if pid in valid_provider_ids and any(kw in name for kw in keywords):
                    return pid
        return None

    rows_by_prov: Dict[str, List[Dict[str, Any]]] = {p["id"]: [] for p in providers_detail}
    red_alerts: List[Dict[str, Any]] = []
    delisted_list: List[Dict[str, Any]] = []

    for code in sorted(all_codes):
        nm = resolve_name(code)
        pid = resolve_provider(code, nm)
        if not pid:
            continue
        dl_info = delisted_map.get(code)
        is_delisted = bool(dl_info)
        chars: List[str] = []
        ok_cnt = 0
        red_keys: List[str] = []
        red_reasons: Dict[str, str] = {}
        for k in ordered_keys:
            if (not is_delisted) and (code in cov_map[k]["bad"]):
                chars.append("R")
                red_keys.append(k)
                reason_txt = (cov_map[k].get("badReasons") or {}).get(code) or "資料未通過防呆驗證"
                red_reasons[k] = reason_txt
            elif code in cov_map[k]["codes"]:
                chars.append("G")
                ok_cnt += 1
            else:
                chars.append("_")
        flags_str = "".join(chars)
        row_obj: Dict[str, Any] = {
            "code": code,
            "name": nm or code,
            "okCount": ok_cnt,
            "flags": flags_str,
        }
        if is_delisted:
            dl_date = str((dl_info or {}).get("date") or "")
            row_obj["delisted"] = True
            row_obj["delistedDate"] = dl_date
            delisted_list.append({
                "code": code,
                "name": nm or code,
                "providerId": pid,
                "providerName": provider_names_by_id.get(pid, pid),
                "delistedDate": dl_date,
            })
        elif red_reasons:
            row_obj["redReasons"] = red_reasons
            red_alerts.append({
                "providerId": pid,
                "providerName": provider_names_by_id.get(pid, pid),
                "code": code,
                "name": nm or code,
                "okCount": ok_cnt,
                "flags": flags_str,
                "redKeys": red_keys,
                "redReasons": red_reasons,
            })
        rows_by_prov[pid].append(row_obj)

    for p in providers_detail:
        rows = rows_by_prov.get(p["id"], [])
        # 異常紅燈置頂，其次正常標的依代號排序，已下市／清算標的放最末
        rows.sort(key=lambda r: (2 if r.get("delisted") else (0 if "R" in r["flags"] else 1), r["code"]))
        active_rows = [r for r in rows if not r.get("delisted")]
        dl_cnt = len(rows) - len(active_rows)
        full7 = sum(1 for r in active_rows if r["okCount"] == 7 and "R" not in r["flags"])
        anom = sum(1 for r in active_rows if "R" in r["flags"])
        p["totalCatalogCount"] = len(active_rows)
        p["full7Count"] = full7
        p["incompleteCount"] = len(active_rows) - full7
        p["anomalyCount"] = anom
        p["delistedCount"] = dl_cnt
        p["etfRows"] = rows

    red_alerts.sort(key=lambda a: (a["providerId"], a["code"]))
    delisted_list.sort(key=lambda a: a["code"])
    return red_alerts, delisted_list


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


def read_expected_sw_version(root: Path) -> str:
    sw_path = root / "service-worker.js"
    if not sw_path.exists():
        return ""
    try:
        txt = sw_path.read_text(encoding="utf-8")
        m = re.search(r"CACHE_NAME\s*=\s*['\"]([^'\"]+)['\"]", txt)
        return m.group(1).strip() if m else ""
    except Exception:
        return ""


def build_storage_summary(checks: List[Dict[str, Any]]) -> Dict[str, Any]:
    total_bytes = sum(int(c.get("fileSizeBytes") or 0) for c in checks)
    largest = max(checks, key=lambda c: int(c.get("fileSizeBytes") or 0)) if checks else None
    largest_file = str(largest.get("file") or "") if largest else ""
    largest_bytes = int(largest.get("fileSizeBytes") or 0) if largest else 0
    warn_bytes = STORAGE_WARN_THRESHOLD_MB * 1024 * 1024
    return {
        "totalBytes": total_bytes,
        "totalFormatted": format_file_size(total_bytes),
        "warnThresholdMB": STORAGE_WARN_THRESHOLD_MB,
        "status": "warn" if total_bytes > warn_bytes else "ok",
        "largestFile": largest_file,
        "largestFileBytes": largest_bytes,
        "largestFileFormatted": format_file_size(largest_bytes),
    }


def load_existing_smoke_test(out_path: Path) -> Optional[Dict[str, Any]]:
    if not out_path.exists():
        return None
    try:
        prev = json.loads(out_path.read_text(encoding="utf-8-sig"))
        st = prev.get("smokeTest") if isinstance(prev, dict) else None
        return st if isinstance(st, dict) else None
    except Exception:
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="FlowSystem ETF 資料庫健康體檢")
    parser.add_argument("--out", default="data_health_status.json", help="輸出健康狀態 JSON 路徑")
    parser.add_argument("--strict-exit", action="store_true", help="僅在 overallStatus == critical 時回傳 exit code 1")
    args = parser.parse_args()

    now_tw = dt.datetime.now(TW_TZ)
    checked_at = now_tw.strftime("%Y-%m-%d %H:%M UTC+8")
    formatted_checked_at = format_tw_datetime(now_tw)

    workflow_crons = read_workflow_crons(WORKFLOW_PATH)
    schedules = build_db_schedules(workflow_crons, now_tw)

    chk_scale, cov_scale = check_scale_db(ROOT_DIR, now_tw)
    chk_holdings, cov_holdings = check_holdings_db(ROOT_DIR, now_tw)
    chk_nav_hist, cov_nav_hist = check_nav_history_db(ROOT_DIR, now_tw)
    chk_div_comp, cov_div_comp = check_div_composition_db(ROOT_DIR, now_tw)
    chk_div_cal, cov_div_cal = check_div_calendar_db(ROOT_DIR, now_tw)
    chk_nav_comp, providers_summary, providers_detail, cov_nav_comp = check_nav_comp_db(ROOT_DIR, now_tw)
    chk_reservoir, cov_reservoir = check_financial_reservoir_db(ROOT_DIR, now_tw)
    utility_rates = check_utility_rates_db(ROOT_DIR, now_tw, schedules["utility_rates"])

    checks = [
        apply_schedule_meta(chk_scale, schedules["scale"]),
        apply_schedule_meta(chk_holdings, schedules["holdings"]),
        apply_schedule_meta(chk_nav_hist, schedules["nav_history"]),
        apply_schedule_meta(chk_div_comp, schedules["div_comp"]),
        apply_schedule_meta(chk_div_cal, schedules["div_calendar"]),
        apply_schedule_meta(chk_nav_comp, schedules["nav_comp"]),
        apply_schedule_meta(chk_reservoir, schedules["reservoir"]),
    ]

    cov_map = {
        "scale": cov_scale,
        "holdings": cov_holdings,
        "nav_history": cov_nav_hist,
        "div_comp": cov_div_comp,
        "div_calendar": cov_div_cal,
        "nav_comp": cov_nav_comp,
        "reservoir": cov_reservoir,
    }
    red_alerts, delisted_list = attach_provider_etf_matrix(providers_detail, cov_map)

    total_catalog_mapped = sum(p.get("totalCatalogCount", 0) for p in providers_detail)
    total_full7 = sum(p.get("full7Count", 0) for p in providers_detail)
    providers_summary["totalCatalogCount"] = total_catalog_mapped
    providers_summary["full7Count"] = total_full7
    providers_summary["redAlertCount"] = len(red_alerts)
    providers_summary["delistedCount"] = len(delisted_list)

    storage_summary = build_storage_summary(checks)
    expected_sw_version = read_expected_sw_version(ROOT_DIR)

    overall = worst_status(*(c["status"] for c in checks), utility_rates["status"])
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

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = ROOT_DIR / out_path
    existing_smoke = load_existing_smoke_test(out_path)

    report: Dict[str, Any] = {
        "version": "3.2",
        "checkedAt": checked_at,
        "formattedCheckedAt": formatted_checked_at,
        "overallStatus": overall,
        "summary": summary,
        "expectedSwVersion": expected_sw_version,
        "storageSummary": storage_summary,
        "etfFlagLegend": ETF_FLAG_LEGEND,
        "stats": {
            "totalChecks": len(checks),
            "ok": ok_cnt,
            "warn": warn_cnt,
            "critical": crit_cnt,
            "navProvidersOk": providers_summary["ok"],
            "navProvidersSkippedGeo": providers_summary["skippedGeo"],
            "navProvidersFailed": providers_summary["failed"],
            "navProvidersTotal": providers_summary["total"],
            "totalCatalogMapped": total_catalog_mapped,
            "totalFull7Etfs": total_full7,
            "redAlertCount": len(red_alerts),
            "delistedCount": len(delisted_list),
        },
        "delistedCount": len(delisted_list),
        "delistedList": delisted_list,
        "redAlerts": red_alerts,
        "providersSummary": providers_summary,
        "providersDetail": providers_detail,
        "checks": checks,
        "utilityRates": utility_rates,
        "repairPrompt": repair_prompt,
    }
    if existing_smoke is not None:
        report["smokeTest"] = existing_smoke

    # 緊湊但保持易讀的 JSON 格式（etfRows 精簡排版，兼顧輕量與 diff 可讀性）
    out_path.write_text(json.dumps(report, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    out_size = out_path.stat().st_size
    icon = {"ok": "OK", "warn": "WARN", "critical": "CRITICAL"}[overall]
    print(f"[HEALTH:{icon}] {formatted_checked_at} | {summary} -> {out_path.name} ({format_file_size(out_size)})")
    for c in checks:
        print(
            f"  [{c['status'].upper():<8}] {c['file']:<34} | {c['formattedUpdatedAt']} ({c['timeSource']}, {c['ageText']}) "
            f"| 下次: {c['nextExpectedFormatted']} | {c['scheduleType']}"
        )

    print(
        f"  [{utility_rates['status'].upper():<8}] {utility_rates['file']:<34} | {utility_rates['formattedUpdatedAt']} ({utility_rates['timeSource']}, {utility_rates['ageText']}) "
        f"| 下次: {utility_rates['nextExpectedFormatted']} | {utility_rates['scheduleType']}"
    )

    if args.strict_exit and (overall == "critical" or utility_rates.get("hasReviewNeeded")):
        print("[STRICT-EXIT] overallStatus=critical or utilityRates review_needed -> exiting with code 1 to trigger CI alert.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
