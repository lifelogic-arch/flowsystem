#!/usr/bin/env python3
"""
update_etf_daily_tech.py — FlowSystem SYS_07 每日排程日線技術位階預算腳本

功能：
1. 從 etf_holdings_db.json（並自動併入 etf_scale_db.json 中的所有活躍／觀察 ETF）
   收集所有台股 ETF 代號。
2. 透過 yfinance 批次下載近 15 個月分割還原／還原股息日線收盤價（auto_adjust=True），
   自動處理上市 (.TW) 與上櫃／債券 ETF (.TWO) 後綴切換。
3. 計算與 SYS_07 前端完全一致的技術位階指標：
   - maLabel ('240MA' 或 '120MA'), maVal, maBiasPct
   - high52w, low52w, pos52wPct, ddFromHigh52wPct, realDailyMddPct
   - close, date, days
4. 將結果無痛寫入 etf_holdings_db.json 的 insights.dailyTech 與 insights.dailyTechDate，
   不覆蓋其他既有欄位，讓 SYS_07 的 Page 1 / Page 4 / Page 6 / Page 7 開啟即 0 秒顯示全市場數據。

使用方式：
  python update_etf_daily_tech.py
  python update_etf_daily_tech.py --holdings etf_holdings_db.json --scale etf_scale_db.json
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import logging
import math
import os
import re
import sys
import tempfile
import time
from typing import Dict, List, Optional, Tuple

try:
    import pandas as pd
    import yfinance as yf
except ImportError as exc:
    sys.stderr.write(
        "缺少必要套件，請先執行: pip install yfinance pandas\n"
        f"原始錯誤: {exc}\n"
    )
    sys.exit(1)


if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

# 避免 Windows 多執行緒寫入 yfinance SQLite 快取鎖死 (database is locked) 與洗版警告
logging.getLogger("yfinance").setLevel(logging.CRITICAL)
try:
    yf.set_tz_cache_location(tempfile.mkdtemp(prefix="yf_tz_"))
except Exception:
    pass


ETF_CODE_RE = re.compile(r"^00[0-9A-Z]{2,6}$")


def clean_code(raw: str) -> str:
    s = str(raw or "").strip().upper()
    s = re.sub(r"\.(TW|TWO)$", "", s)
    return s


def collect_etf_codes(holdings_db: dict, scale_path: Optional[str]) -> List[str]:
    codes = set()

    # 1. From etf_holdings_db.json
    items = holdings_db.get("items") or {}
    if isinstance(items, dict):
        for k in items.keys():
            c = clean_code(k)
            if ETF_CODE_RE.match(c):
                codes.add(c)

    # 2. Optionally merge from etf_scale_db.json (covers ETFs without holdings table)
    if scale_path and os.path.isfile(scale_path):
        try:
            with open(scale_path, "r", encoding="utf-8") as f:
                scale_db = json.load(f)
            months = scale_db.get("months") or {}
            if isinstance(months, dict) and months:
                latest_yms = sorted(months.keys())[-3:]
                for ym in latest_yms:
                    m_items = (months.get(ym) or {}).get("items") or {}
                    if isinstance(m_items, dict):
                        for k in m_items.keys():
                            c = clean_code(k)
                            if ETF_CODE_RE.match(c):
                                codes.add(c)
        except Exception as exc:
            print(f"[WARN] 無法讀取 {scale_path}，僅使用 holdings 標的清單: {exc}")

    return sorted(codes)


def preferred_suffix(code: str) -> str:
    # 台灣債券 ETF 多數以 B 結尾並掛牌於櫃買中心 (.TWO)
    return ".TWO" if code.endswith("B") else ".TW"


def alternate_suffix(suffix: str) -> str:
    return ".TW" if suffix == ".TWO" else ".TWO"


def extract_close_series(df: pd.DataFrame, ticker: str, single_mode: bool) -> Optional[pd.Series]:
    if df is None or df.empty:
        return None
    try:
        if single_mode:
            if "Close" in df.columns:
                ser = df["Close"]
            elif isinstance(df.columns, pd.MultiIndex):
                ser = df.xs("Close", axis=1, level=0)
                if isinstance(ser, pd.DataFrame):
                    ser = ser.iloc[:, 0]
            else:
                return None
        else:
            if isinstance(df.columns, pd.MultiIndex):
                if ticker in df.columns.get_level_values(0):
                    sub = df[ticker]
                    ser = sub["Close"] if "Close" in sub.columns else None
                elif "Close" in df.columns.get_level_values(0) and ticker in df["Close"].columns:
                    ser = df["Close"][ticker]
                else:
                    return None
            else:
                return None

        if ser is None:
            return None
        if isinstance(ser, pd.DataFrame):
            ser = ser.iloc[:, 0]
        ser = pd.to_numeric(ser, errors="coerce").dropna()
        ser = ser[ser > 0]
        return ser if len(ser) > 0 else None
    except Exception:
        return None


def download_batch(tickers: List[str], period: str = "15mo", chunk_size: int = 25) -> Dict[str, pd.Series]:
    result: Dict[str, pd.Series] = {}
    for i in range(0, len(tickers), chunk_size):
        chunk = tickers[i : i + chunk_size]
        if not chunk:
            continue
        single_mode = len(chunk) == 1
        for attempt in range(2):
            try:
                df = yf.download(
                    tickers=chunk if not single_mode else chunk[0],
                    period=period,
                    interval="1d",
                    auto_adjust=True,
                    group_by="ticker",
                    threads=False,
                    progress=False,
                )
                for tk in chunk:
                    ser = extract_close_series(df, tk, single_mode=single_mode)
                    if ser is not None and len(ser) > 0:
                        result[tk] = ser
                break
            except Exception as exc:
                if attempt == 0:
                    time.sleep(1.5)
                else:
                    print(f"[WARN] 批次下載失敗 ({chunk[0]}..{chunk[-1]}): {exc}")
        if i + chunk_size < len(tickers):
            time.sleep(0.35)
    return result



def normalize_unadjusted_splits(prices: List[float]) -> Tuple[List[float], int]:
    """偵測並前向還原 yfinance 未回溯調整的股票分割／反分割斷層。

    規則：
    - 單日收盤比值 <= 0.58（暴跌 >= 42%，對應 1拆2 以上分割）或 >= 1.75（暴漲 >= 75%，對應 2併1 以上反分割）
    - 確認次日（若存在）仍停留在新價位區間，避免單日髒點誤判
    - 若倍率接近整數（誤差 <= 12%），優先貼齊整數分割比（保留當日真實漲跌）；否則採實際比值
    """
    n = len(prices)
    if n < 3:
        return prices, 0
    adj = list(prices)
    fix_count = 0
    for i in range(1, n):
        prev_p = adj[i - 1]
        curr_p = adj[i]
        if prev_p <= 0 or curr_p <= 0:
            continue
        ratio = curr_p / prev_p
        if not (ratio <= 0.58 or ratio >= 1.75):
            continue
        # 若非最後一日，確認次日並未彈回舊價位（過濾單日壞資料）
        if i + 1 < n and adj[i + 1] > 0:
            next_vs_curr = adj[i + 1] / curr_p
            if not (0.65 <= next_vs_curr <= 1.55):
                continue
        # 若前一日為單日異常跳點且今日已回到前兩日價位，僅修正該單日壞點而不觸發分割還原
        if i >= 2 and adj[i - 2] > 0:
            curr_vs_prev2 = curr_p / adj[i - 2]
            if 0.65 <= curr_vs_prev2 <= 1.55:
                adj[i - 1] = (adj[i - 2] + curr_p) / 2.0
                continue

        if ratio <= 0.58:
            inv = prev_p / curr_p
            nearest_k = round(inv)
            factor = (1.0 / nearest_k) if (nearest_k >= 2 and abs(inv - nearest_k) / nearest_k <= 0.12) else ratio
        else:
            nearest_k = round(ratio)
            factor = float(nearest_k) if (nearest_k >= 2 and abs(ratio - nearest_k) / nearest_k <= 0.12) else ratio

        for j in range(i):
            adj[j] *= factor
        fix_count += 1
    return adj, fix_count


def compute_tech_metrics(ser: pd.Series, code: str = "") -> Optional[dict]:
    if ser is None or len(ser) == 0:
        return None
    ser = ser.sort_index()
    prices = [float(v) for v in ser.values if math.isfinite(float(v)) and float(v) > 0]
    days = len(prices)
    if days == 0:
        return None

    prices, split_fixes = normalize_unadjusted_splits(prices)
    if split_fixes > 0 and code:
        print(f"[SPLIT-FIX] {code} 偵測到未還原分割/反分割斷層 ({split_fixes} 次)，已自動前向還原歷史日線")

    latest_price = prices[-1]
    latest_idx = ser.index[-1]
    latest_date = (
        latest_idx.strftime("%Y-%m-%d")
        if hasattr(latest_idx, "strftime")
        else str(latest_idx)[:10]
    )

    ma_label = ""
    ma_val = None
    ma_bias_pct = None
    if days >= 240:
        ma_val = sum(prices[-240:]) / 240.0
        ma_label = "240MA"
    elif days >= 120:
        ma_val = sum(prices[-120:]) / 120.0
        ma_label = "120MA"
    if ma_val and ma_val > 0:
        ma_bias_pct = ((latest_price - ma_val) / ma_val) * 100.0

    high_52w = None
    low_52w = None
    pos_52w_pct = None
    dd_from_high_52w_pct = None
    real_daily_mdd_pct = None

    if days >= 60:
        w_slice = prices[-min(252, days) :]
        high_52w = max(w_slice)
        low_52w = min(w_slice)
        if high_52w > low_52w:
            pos_52w_pct = max(0.0, min(100.0, ((latest_price - low_52w) / (high_52w - low_52w)) * 100.0))
        if high_52w > 0:
            dd_from_high_52w_pct = ((latest_price - high_52w) / high_52w) * 100.0

        pk = w_slice[0]
        worst_dd = 0.0
        for p in w_slice[1:]:
            if p > pk:
                pk = p
            if pk > 0:
                dd = ((p - pk) / pk) * 100.0
                if dd < worst_dd:
                    worst_dd = dd
        real_daily_mdd_pct = worst_dd

    if ma_bias_pct is None and pos_52w_pct is None:
        return None

    return {
        "date": latest_date,
        "close": round(latest_price, 4),
        "days": days,
        "maLabel": ma_label,
        "maVal": round(ma_val, 4) if ma_val is not None else None,
        "maBiasPct": round(ma_bias_pct, 2) if ma_bias_pct is not None else None,
        "high52w": round(high_52w, 4) if high_52w is not None else None,
        "low52w": round(low_52w, 4) if low_52w is not None else None,
        "pos52wPct": round(pos_52w_pct, 1) if pos_52w_pct is not None else None,
        "ddFromHigh52wPct": round(dd_from_high_52w_pct, 2) if dd_from_high_52w_pct is not None else None,
        "realDailyMddPct": round(real_daily_mdd_pct, 2) if real_daily_mdd_pct is not None else None,
    }


def atomic_write_json(path: str, data: dict) -> None:
    parent = os.path.dirname(os.path.abspath(path)) or "."
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_daily_tech_", suffix=".json", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp_path, path)
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


def main() -> int:
    parser = argparse.ArgumentParser(description="更新 etf_holdings_db.json 內的全市場 ETF 240MA 乖離與 52 週位階")
    parser.add_argument("--holdings", default="etf_holdings_db.json", help="etf_holdings_db.json 路徑")
    parser.add_argument("--scale", default="etf_scale_db.json", help="選填 etf_scale_db.json 路徑（補齊無成分股表之 ETF）")
    parser.add_argument("--period", default="15mo", help="yfinance 下載區間（預設 15mo，涵蓋 240MA 與 252 日 52 週）")
    parser.add_argument("--chunk-size", type=int, default=25, help="每批次下載檔數（預設 25）")
    args = parser.parse_args()

    if not os.path.isfile(args.holdings):
        sys.stderr.write(f"[ERROR] 找不到 {args.holdings}\n")
        return 1

    with open(args.holdings, "r", encoding="utf-8") as f:
        holdings_db = json.load(f)

    codes = collect_etf_codes(holdings_db, args.scale)
    if not codes:
        sys.stderr.write("[ERROR] 未找到任何有效的 ETF 代號\n")
        return 1

    print(f"[INFO] 準備更新 {len(codes)} 檔 ETF 的 240MA 乖離與 52 週位階...")

    # Pass 1: primary suffix (.TW or .TWO for B-suffix)
    primary_map: List[Tuple[str, str]] = [(c, c + preferred_suffix(c)) for c in codes]
    series_by_ticker = download_batch([tk for _, tk in primary_map], period=args.period, chunk_size=args.chunk_size)

    resolved: Dict[str, pd.Series] = {}
    retry_list: List[Tuple[str, str]] = []
    for c, tk in primary_map:
        if tk in series_by_ticker:
            resolved[c] = series_by_ticker[tk]
        else:
            alt_tk = c + alternate_suffix(preferred_suffix(c))
            retry_list.append((c, alt_tk))

    # Pass 2: alternate suffix for missing tickers
    if retry_list:
        print(f"[INFO] 第一輪完成 {len(resolved)} 檔，針對其餘 {len(retry_list)} 檔自動嘗試切換 .TW / .TWO...")
        alt_series = download_batch([tk for _, tk in retry_list], period=args.period, chunk_size=args.chunk_size)
        for c, alt_tk in retry_list:
            if alt_tk in alt_series:
                resolved[c] = alt_series[alt_tk]

    daily_tech: Dict[str, dict] = {}
    latest_dates: List[str] = []
    for c in codes:
        ser = resolved.get(c)
        if ser is None:
            continue
        metrics = compute_tech_metrics(ser, code=c)
        if metrics:
            daily_tech[c] = metrics
            if metrics.get("date"):
                latest_dates.append(metrics["date"])

    if not daily_tech:
        sys.stderr.write("[ERROR] 本次未成功計算任何 ETF 的日線技術位階，保留原檔不覆寫。\n")
        return 1

    insights = holdings_db.get("insights")
    if not isinstance(insights, dict):
        insights = {}
        holdings_db["insights"] = insights

    insights["dailyTech"] = daily_tech
    insights["dailyTechDate"] = max(latest_dates) if latest_dates else dt.date.today().isoformat()
    insights["dailyTechUpdatedAt"] = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).strftime("%Y-%m-%d %H:%M:%S")
    insights["dailyTechCount"] = len(daily_tech)

    atomic_write_json(args.holdings, holdings_db)
    print(
        f"[OK] 成功寫入 {len(daily_tech)} / {len(codes)} 檔 ETF 日線位階 "
        f"(最新交易日: {insights['dailyTechDate']}) -> {args.holdings}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())