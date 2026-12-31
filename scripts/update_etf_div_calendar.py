#!/usr/bin/env python3
"""
update_etf_div_calendar.py — FlowSystem SYS_07 全市場 ETF 精準配息日曆與組成資料庫建置腳本 (v5.0)

功能：
1. 從 etf_scale_db.json、etf_holdings_db.json、etf_nav_comp_db.json 與 etf_div_composition_db.json
   收集全市場台股 ETF 代號（上市＋上櫃／債券／主動股／主動債／平衡型）。
2. 無損增量合併既有 etf_div_calendar.json（保留全部既有正確歷史與既有有效 payDate／組成欄位，
   並自動偵測清理異常 payDate < exDate 紀錄待重抓補齊）。
3. 多軌官方來源抓取精準除息交易日 (ex)、收益分配發放日 (pay) 與每單位配息金額 (div)：
   - 上市歷史（雙軌）：
     (a) 證交所 ETF 收益分配表 (twse.com.tw/rwd/zh/ETF/etfDiv)
     (b) 證交所除權息計算結果表 (twse.com.tw/rwd/zh/exRight/TWT49U) 補齊 prePrice 與遺漏期別
   - 上市預告（未來除息日）：
     證交所 OpenAPI 除權除息預告表 (openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL) ＋ RWD TWT48U 備援
   - 上櫃／債券歷史與預告：
     櫃買中心除權息結果表 (exDailyQ) ＋ 櫃買 OpenAPI 除權除息預告表 (tpex_exright_prepost)
   - 證交所 ETF e添富「收益分配重大消息」爬蟲（上市第一/二階段公告，含 4 項組成占比＋權利金分項＋防錯字）
   - 櫃買中心 ETF 訊息中心「收益分配重大訊息」官方 JSON API (info.tpex.org.tw/api/etfMaInfo & etfMaInfoDetail)：
     補齊全部上櫃／債券／主動債／平衡型 ETF 之未來除息公告、精準發放日 (pay) 與官方組成占比
   - 同步整合本機 etf_div_composition_db.json（補齊缺漏事件、發放日與組成占比）
   - FinMind TaiwanStockDividend 針對缺發放日或新標的精準補漏
4. 嚴格防呆驗證（合法 ISO 日期、ex <= pay 且間隔合理、非待公告事件 div > 0、不以空 pay 覆蓋有效 pay、
   組成總和 95%～105%）與分來源快速熔斷，避免單一來源異常卡死 GitHub Actions。
5. 產出輕量靜態 etf_div_calendar.json，100% 相容前端首頁、跑馬燈、SYS_07 與 SYS_08 讀取格式。

使用方式：
  python update_etf_div_calendar.py
  python update_etf_div_calendar.py --out etf_div_calendar.json
  python update_etf_div_calendar.py --out etf_div_calendar.json --full-backfill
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
    sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ETF_CODE_RE = re.compile(r"^00[0-9A-Z]{2,6}$")
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)


class CircuitBreaker:
    """Per-source consecutive error circuit breaker to prevent hanging CI runners."""

    def __init__(self, limit: int = 8) -> None:
        self.limit = limit
        self._errors: Dict[str, int] = {}
        self._tripped: Set[str] = set()

    def is_tripped(self, source: str) -> bool:
        return source in self._tripped

    def record_success(self, source: str) -> None:
        self._errors[source] = 0

    def record_error(self, source: str) -> None:
        cnt = self._errors.get(source, 0) + 1
        self._errors[source] = cnt
        if cnt >= self.limit and source not in self._tripped:
            self._tripped.add(source)
            print(f"[CIRCUIT] Source '{source}' tripped after {cnt} consecutive errors; skipping remaining requests cleanly.")


BREAKER = CircuitBreaker(limit=8)


def build_ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    # Python 3.13+ enables VERIFY_X509_STRICT by default, which rejects TWCA/TWSE/TPEx certs missing SKI
    if hasattr(ssl, "VERIFY_X509_STRICT"):
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    return ctx


SSL_CTX = build_ssl_context()


def http_get_text(
    url: str,
    timeout: int = 16,
    referer: str = "",
    accept: str = "*/*",
    source: str = "GENERIC",
) -> Optional[str]:
    if BREAKER.is_tripped(source):
        return None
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
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
            txt = resp.read().decode("utf-8", errors="replace")
            BREAKER.record_success(source)
            return txt
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            BREAKER.record_success(source)
        else:
            BREAKER.record_error(source)
            print(f"[WARN] GET HTTP {exc.code} ({url[:95]}...)")
        return None
    except Exception as exc:
        BREAKER.record_error(source)
        print(f"[WARN] GET failed ({url[:95]}...): {exc}")
        return None


def http_get_json(url: str, timeout: int = 16, referer: str = "", source: str = "GENERIC") -> Optional[Any]:
    raw = http_get_text(
        url,
        timeout=timeout,
        referer=referer,
        accept="application/json, text/javascript, */*; q=0.01",
        source=source,
    )
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception as exc:
        print(f"[WARN] JSON parse failed ({url[:95]}...): {exc}")
        return None


def http_post_json(
    url: str,
    form_body: str,
    timeout: int = 16,
    referer: str = "",
    origin: str = "",
    source: str = "TPEX_MA",
) -> Optional[Any]:
    if BREAKER.is_tripped(source):
        return None
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    }
    if referer:
        headers["Referer"] = referer
    if origin:
        headers["Origin"] = origin

    req = urllib.request.Request(url, data=form_body.encode("utf-8"), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            BREAKER.record_success(source)
            return json.loads(raw)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            BREAKER.record_success(source)
        else:
            BREAKER.record_error(source)
            print(f"[WARN] POST HTTP {exc.code} ({url[:95]}...)")
        return None
    except Exception as exc:
        BREAKER.record_error(source)
        print(f"[WARN] POST failed ({url[:95]}...): {exc}")
        return None


def is_valid_iso_date(s: str) -> bool:
    if not s or not ISO_DATE_RE.match(s):
        return False
    try:
        y, m, d = int(s[0:4]), int(s[5:7]), int(s[8:10])
        if not (1995 <= y <= 2099):
            return False
        dt.date(y, m, d)
        return True
    except ValueError:
        return False


def is_valid_pay_date(ex: str, pay: str) -> bool:
    """Validate payDate >= exDate and within a reasonable window (<= 180 days)."""
    if not (is_valid_iso_date(ex) and is_valid_iso_date(pay)):
        return False
    try:
        ex_dt = dt.date.fromisoformat(ex)
        pay_dt = dt.date.fromisoformat(pay)
        diff = (pay_dt - ex_dt).days
        return 0 <= diff <= 180
    except ValueError:
        return False


def parse_roc_or_iso_date(raw: Any) -> str:
    s = str(raw or "").strip()
    if not s:
        return ""
    out = ""
    # YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
    m = re.match(r"^(\d{4})\s*[\/\-\.年]\s*(\d{1,2})\s*[\/\-\.月]\s*(\d{1,2})\s*日?$", s)
    if m:
        out = f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    # YYYYMMDD
    elif re.match(r"^(\d{4})(\d{2})(\d{2})$", s):
        m = re.match(r"^(\d{4})(\d{2})(\d{2})$", s)
        if m and 1995 <= int(m.group(1)) <= 2099:
            out = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    # ROC 7-digit compact: 1151216 -> 2026-12-16
    elif re.match(r"^(\d{3})(\d{2})(\d{2})$", s):
        m = re.match(r"^(\d{3})(\d{2})(\d{2})$", s)
        if m and 80 <= int(m.group(1)) <= 200:
            out = f"{int(m.group(1)) + 1911:04d}-{m.group(2)}-{m.group(3)}"
    # ROC delimited: 115/12/16 or 115年12月16日 or 115.12.16
    elif re.match(r"^(\d{2,3})\s*[年\/\-\.]\s*(\d{1,2})\s*[月\/\-\.]\s*(\d{1,2})\s*日?$", s):
        m = re.match(r"^(\d{2,3})\s*[年\/\-\.]\s*(\d{1,2})\s*[月\/\-\.]\s*(\d{1,2})\s*日?$", s)
        if m and 80 <= int(m.group(1)) <= 200:
            out = f"{int(m.group(1)) + 1911:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"

    return out if is_valid_iso_date(out) else ""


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


def collect_etf_codes(
    scale_path: str,
    holdings_path: str,
    nav_comp_path: str = "etf_nav_comp_db.json",
    div_comp_path: str = "etf_div_composition_db.json",
) -> Set[str]:
    codes: Set[str] = set()
    if os.path.exists(scale_path):
        try:
            with open(scale_path, "r", encoding="utf-8-sig") as f:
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

    for extra_path in (holdings_path, nav_comp_path, div_comp_path):
        if extra_path and os.path.exists(extra_path):
            try:
                with open(extra_path, "r", encoding="utf-8-sig") as f:
                    xdb = json.load(f)
                for c in (xdb.get("etfs") or xdb.get("items") or {}).keys():
                    cu = str(c).strip().upper()
                    if ETF_CODE_RE.match(cu):
                        codes.add(cu)
            except Exception as exc:
                print(f"[WARN] Failed reading {extra_path}: {exc}")

    return codes


def load_existing_calendar(out_path: str) -> Tuple[Dict[str, Dict[str, Dict[str, Any]]], int]:
    store: Dict[str, Dict[str, Dict[str, Any]]] = {}
    cleaned_bad_pay = 0
    if not os.path.exists(out_path):
        return store, 0
    try:
        with open(out_path, "r", encoding="utf-8-sig") as f:
            data = json.load(f)
        items = data.get("items") or {}
        for code, obj in items.items():
            cu = str(code).strip().upper()
            if not ETF_CODE_RE.match(cu):
                continue
            ev_list = obj.get("events") if isinstance(obj, dict) else (obj if isinstance(obj, list) else [])
            if not isinstance(ev_list, list):
                continue
            bucket = store.setdefault(cu, {})
            for ev in ev_list:
                if not isinstance(ev, dict):
                    continue
                ex = parse_roc_or_iso_date(ev.get("ex"))
                if not ex:
                    continue
                cleaned = dict(ev, ex=ex)
                # Guardrail: clean invalid payDate (e.g. pay < ex typo) so it can be re-fetched cleanly
                pay_raw = cleaned.get("pay")
                if pay_raw:
                    pay_iso = parse_roc_or_iso_date(pay_raw)
                    if pay_iso and is_valid_pay_date(ex, pay_iso):
                        cleaned["pay"] = pay_iso
                    else:
                        print(f"[CLEAN] Removed anomalous payDate on {cu} ex={ex}: bad pay={pay_raw} (will re-fetch)")
                        cleaned.pop("pay", None)
                        cleaned_bad_pay += 1
                else:
                    cleaned.pop("pay", None)
                rec_raw = cleaned.get("rec")
                if rec_raw:
                    rec_iso = parse_roc_or_iso_date(rec_raw)
                    if rec_iso:
                        cleaned["rec"] = rec_iso
                    else:
                        cleaned.pop("rec", None)
                else:
                    cleaned.pop("rec", None)

                # Guardrail: drop non-pending invalid div <= 0
                div_val = parse_float_safe(cleaned.get("div"))
                if div_val is not None and div_val > 0:
                    cleaned["div"] = round(div_val, 6)
                    cleaned.pop("pending", None)
                elif cleaned.get("pending"):
                    cleaned.pop("div", None)
                    cleaned["pending"] = True
                else:
                    continue
                bucket[ex] = cleaned
    except Exception as exc:
        print(f"[WARN] Could not load existing {out_path}: {exc}")
    return store, cleaned_bad_pay


def merge_event(store: Dict[str, Dict[str, Dict[str, Any]]], code: str, ev: Dict[str, Any]) -> None:
    cu = str(code).strip().upper()
    if not ETF_CODE_RE.match(cu):
        return
    ex = parse_roc_or_iso_date(ev.get("ex"))
    if not ex:
        return

    # Validate incoming div / pending
    div_val = parse_float_safe(ev.get("div"))
    has_pos_div = div_val is not None and div_val > 0
    is_pending = bool(ev.get("pending")) and not has_pos_div

    bucket = store.setdefault(cu, {})
    prev = bucket.get(ex, {})

    # Do not create a brand-new event that has neither positive div nor pending flag
    if not prev and not has_pos_div and not is_pending:
        return

    merged = dict(prev)
    merged["ex"] = ex

    # Never overwrite a valid existing payDate with empty or invalid payDate; enforce ex <= pay <= ex+180d
    pay_in = parse_roc_or_iso_date(ev.get("pay"))
    if pay_in and is_valid_pay_date(ex, pay_in):
        merged["pay"] = pay_in

    rec_in = parse_roc_or_iso_date(ev.get("rec"))
    if rec_in:
        merged["rec"] = rec_in

    if has_pos_div:
        merged["div"] = round(float(div_val), 6)
        merged.pop("pending", None)
    elif is_pending and not merged.get("div"):
        merged["pending"] = True

    pre_raw = ev.get("prePrice")
    if pre_raw is not None:
        pre_f = parse_float_safe(pre_raw)
        if pre_f is not None and pre_f > 0:
            merged["prePrice"] = round(pre_f, 2)

    # Validate 4-component breakdown sum in 95..105 before accepting composition update
    comp_keys = ("c54", "cap", "eq", "int")
    in_comp = {k: parse_float_safe(ev.get(k)) for k in comp_keys if ev.get(k) is not None}
    if in_comp:
        valid_vals = all(v is not None and 0.0 <= v <= 100.01 for v in in_comp.values())
        comp_sum = sum(v for v in in_comp.values() if v is not None) if valid_vals else 0.0
        if valid_vals and 95.0 <= comp_sum <= 105.0:
            for ck in comp_keys:
                if ck in in_comp and in_comp[ck] is not None:
                    merged[ck] = round(float(in_comp[ck]), 2)
                elif ck not in merged:
                    merged[ck] = 0.0
    opt_p = parse_float_safe(ev.get("optPremiumPct"))
    if opt_p is not None and 0.0 < opt_p <= 100.01:
        merged["optPremiumPct"] = round(float(opt_p), 2)

    if ev.get("src"):
        if not merged.get("src") or ev["src"] in ("TWSE_ANN", "TPEX_ANN", "TWSE"):
            merged["src"] = ev["src"]

    bucket[ex] = merged


def clean_plain_text(raw_html: str) -> str:
    if not raw_html:
        return ""
    s = re.sub(r"<script[^>]*>.*?</script>", " ", raw_html, flags=re.I | re.S)
    s = re.sub(r"<style[^>]*>.*?</style>", " ", s, flags=re.I | re.S)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html_lib.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def is_distribution_announcement_title(title: str) -> Tuple[bool, bool]:
    """Return (is_relevant, is_stage2) after stripping MOPS line-wrap whitespace."""
    if not title:
        return False, False
    compact = re.sub(r"\s+", "", title)
    # Exclude non-distribution / non-dividend notices
    if re.search(r"不予分配|不分配|調整.{0,6}發放日|變更.{0,6}發放日|款項匯付|匯付時程|終止|合併|修訂|修正|清算", compact):
        if not re.search(r"更正|組成[占佔]比|實際", compact):
            return False, False
    is_stage2 = bool(
        re.search(
            r"實際配發|實際收益分配|實際分配|收益分配實際|決定做成日|評價每受益權單位|組成[占佔]比|更正|配發金額|分配金額",
            compact,
        )
    )
    # Catch long-name truncated titles (e.g. 00989B on TPEx)
    if not is_stage2 and re.match(r"^公告.+ETF.+基金", compact):
        if not re.search(r"評價結果|預估|不分配|不予分配|終止|合併|修正|修訂|異動|調整|變更|匯付|暫停|恢復|清算", compact):
            is_stage2 = True
    is_relevant = is_stage2 or bool(re.search(r"收益分配|配息金額|預估收益分配", compact))
    return is_relevant, is_stage2


def parse_composition_from_text(text: str) -> Dict[str, float]:
    """Extract 4 official ETF dividend composition percentages from TWSE/TPEx announcement text."""
    if not text:
        return {}
    clean = clean_plain_text(text)

    # Lock strictly onto the official composition section to avoid trust-contract clause false positives
    m_sec = re.search(r"(?:預估)?(?:收益分配組成|股息)[占佔]比.{0,1200}", clean)
    if not m_sec:
        return {}
    comp_text = m_sec.group(0)

    # Fix human filing typo where letter o/O is typed instead of digit 0 (e.g. 1oo.oo%, oo.oo%)
    comp_text = re.sub(
        r"(?<![A-Za-z])([0-9oO]+(?:\.[0-9oO]+)?)\s*%",
        lambda m: re.sub(r"[oO]", "0", m.group(1)) + "%",
        comp_text,
    )

    def match_first(pats: List[str]) -> Optional[float]:
        for pat in pats:
            m = re.search(pat, comp_text)
            if m:
                val = parse_float_safe(m.group(1))
                if val is not None and 0.0 <= val <= 100.0:
                    return round(val, 2)
        return None

    c54 = match_first([
        r"股利(?:或盈餘|[\(（]盈餘[\)）])?所得(?:\s*[\(（][^\)）]{0,24}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
        r"(?:股利或盈餘所得|國內股利所得|股利所得|54C)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%",
    ])
    p_int = match_first([
        r"(?:海外|境外)?利息所得(?:\s*[\(（][^\)）]{0,24}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
        r"(?:利息所得|海外利息所得|境外利息|5A)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%",
    ])
    p_eq = match_first([
        r"收益(?:分配)?平準金(?:\s*[\(（][^\)）]{0,24}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
        r"(?:收益平準金|收益分配平準金)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%",
    ])
    p_cap_base = match_first([
        r"(?:已實現)?資本利得(?:\s*[\(（][^\)）]{0,30}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
        r"(?:已實現資本利得|資本損益平準金|國內財產交易所得|財產交易所得|76)[^0-9%]{0,40}(\d+(?:\.\d+)?)\s*%",
    ])
    p_cap_opt = match_first([
        r"已實現資本利得\s*[-－—]\s*賣出選擇權權利金(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
        r"賣出選擇權權利金(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
        r"選擇權權利金(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
    ])
    p_other_raw = match_first([
        r"其他所得(?:\s*[\(（][^\)）]{0,24}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%",
    ])

    if all(v is None for v in (c54, p_int, p_eq, p_cap_base, p_cap_opt, p_other_raw)):
        return {}

    v54 = c54 or 0.0
    v_eq = p_eq or 0.0
    v_cap = round((p_cap_base or 0.0) + (p_cap_opt or 0.0), 2)
    v_int = round((p_int or 0.0) + (p_other_raw or 0.0), 2)
    total = v54 + v_eq + v_cap + v_int
    if not (95.0 <= total <= 105.0):
        return {}
    out = {"c54": round(v54, 2), "eq": round(v_eq, 2), "cap": v_cap, "int": v_int}
    if p_cap_opt is not None and p_cap_opt > 0:
        out["optPremiumPct"] = round(p_cap_opt, 2)
    return out


def parse_announcement_detail_html(
    raw_html: str,
    fallback_code: str = "",
    src_tag: str = "TWSE_ANN",
) -> Optional[Tuple[str, Dict[str, Any]]]:
    """Parse TWSE or TPEx ETF distribution announcement text for ex/pay/rec/div + 4 composition percentages."""
    if not raw_html:
        return None
    clean = clean_plain_text(raw_html)

    code = fallback_code.strip().upper()
    if not ETF_CODE_RE.match(code):
        mc = re.search(r"(?:證券代號|基金代號|代號)\s*[:：]?\s*(00[0-9A-Z]{2,6})", clean)
        if mc:
            code = mc.group(1).upper()
    if not ETF_CODE_RE.match(code):
        return None

    m_ex = re.search(r"除息交易日\s*[:：]\s*([0-9]{2,4}\s*[\/\-\.年]\s*[0-9]{1,2}\s*[\/\-\.月]\s*[0-9]{1,2}\s*日?)", clean)
    ex = parse_roc_or_iso_date(m_ex.group(1)) if m_ex else ""
    if not ex:
        return None

    m_pay = re.search(r"收益分配發放日\s*[:：]\s*([0-9]{2,4}\s*[\/\-\.年]\s*[0-9]{1,2}\s*[\/\-\.月]\s*[0-9]{1,2}\s*日?)", clean)
    pay = parse_roc_or_iso_date(m_pay.group(1)) if m_pay else ""
    if pay and not is_valid_pay_date(ex, pay):
        pay = ""

    m_rec = re.search(r"收益分配基準日\s*[:：]\s*([0-9]{2,4}\s*[\/\-\.年]\s*[0-9]{1,2}\s*[\/\-\.月]\s*[0-9]{1,2}\s*日?)", clean)
    rec = parse_roc_or_iso_date(m_rec.group(1)) if m_rec else ""

    div_val: Optional[float] = None
    # Pattern 0: direct unit amount (with or without '元', e.g. '2.每受益權單位配發金額:0.121')
    m_div0 = re.search(
        r"每受益權單位(?:實際)?(?:配發金額|將發放|將配發|發放|配發)\s*(?:為)?\s*[:：]?\s*(?:新[臺台]幣)?\s*(\d+(?:\.\d+)?)\s*(?:元整|元|(?=\s|$|[。，；,;\(（]))",
        clean,
    )
    if m_div0:
        v0 = parse_float_safe(m_div0.group(1))
        if v0 is not None and 0 < v0 < 500:
            div_val = v0
    if div_val is None:
        m_div1 = re.search(
            r"每受益權單位(?:實際)?(?:配發金額|將發放|將配發|發放|配發)[^0-9]{0,24}(?:新[臺台]幣)?\s*(\d+(?:\.\d+)?)\s*元",
            clean,
        )
        if m_div1:
            v1 = parse_float_safe(m_div1.group(1))
            if v1 is not None and 0 < v1 < 500:
                div_val = v1
    if div_val is None:
        m_div2 = re.search(
            r"每(?:1,?000|壹仟)個受益權單位(?:分配|配發)?現金收益[^0-9]{0,16}(?:新[臺台]幣)?\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*元",
            clean,
        )
        if m_div2:
            v1000 = parse_float_safe(m_div2.group(1))
            if v1000 is not None and v1000 > 0:
                div_val = round(v1000 / 1000.0, 6)

    comp = parse_composition_from_text(clean)
    ev: Dict[str, Any] = {"ex": ex, "pay": pay, "rec": rec, "src": src_tag}
    if div_val is not None and div_val > 0:
        ev["div"] = div_val
    else:
        # Stage-1 upcoming ex-dividend announcement without actual amount yet
        ev["pending"] = True
    ev.update(comp)
    return code, ev


def has_complete_event_around(
    store: Dict[str, Dict[str, Dict[str, Any]]],
    code: str,
    ann_date_iso: str,
    require_comp: bool = True,
) -> bool:
    """Check if store already has a complete (div + pay + optional composition) event near ann_date."""
    bucket = store.get(code)
    if not bucket or not ann_date_iso:
        return False
    try:
        ann_dt = dt.date.fromisoformat(ann_date_iso)
    except ValueError:
        return False
    for ex_str, ev in bucket.items():
        if not ev.get("pay") or not ev.get("div") or ev.get("pending"):
            continue
        if require_comp and not any(ev.get(k) is not None for k in ("c54", "cap", "eq", "int")):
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
    2. Upcoming ex-dividend / pay dates & actual amounts
    """
    base = "https://www.twse.com.tw"
    list_referer = "https://www.twse.com.tw/zh/ETFortune/announcementList?type=distribution"
    candidates: List[Tuple[str, str, str, bool]] = []
    seen_urls: Set[str] = set()

    offset = 0
    for _page in range(max_pages):
        if BREAKER.is_tripped("TWSE_ANN"):
            break
        list_url = f"{base}/zh/ETFortune/announcementList?max=10&offset={offset}&type=distribution"
        raw = http_get_text(list_url, timeout=18, referer=list_referer, accept="text/html,*/*", source="TWSE_ANN")
        if not raw:
            break

        matches = re.findall(
            r'href=["\']([^"\']*ETFortune/announcement\?[^"\']+)["\'][^>]*>(.*?)</a>',
            raw,
            flags=re.I | re.S,
        )
        if not matches:
            break

        page_unique_hrefs: Set[str] = set()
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
            title_txt = clean_plain_text(title_raw)

            if fund and not ETF_CODE_RE.match(fund):
                continue
            is_rel, is_stage2 = is_distribution_announcement_title(title_txt)
            if not is_rel:
                continue
            if fund and ann_d and has_complete_event_around(store, fund, ann_d, require_comp=True):
                continue

            candidates.append((full_url, fund, ann_d, is_stage2))

        step = max(1, len(page_unique_hrefs))
        offset += step
        time.sleep(0.16)

    stage2 = sorted([c for c in candidates if c[3]], key=lambda x: x[2] or "", reverse=True)
    stage1 = sorted([c for c in candidates if not c[3]], key=lambda x: x[2] or "", reverse=True)
    ordered = (stage2 + stage1)[:max_details]

    merged_cnt = 0
    comp_cnt = 0
    for url, fund, _ann_d, _is_s2 in ordered:
        if BREAKER.is_tripped("TWSE_ANN"):
            break
        detail_html = http_get_text(url, timeout=16, referer=list_referer, accept="text/html,*/*", source="TWSE_ANN")
        if detail_html:
            parsed = parse_announcement_detail_html(detail_html, fallback_code=fund, src_tag="TWSE_ANN")
            if parsed:
                c_code, ev = parsed
                merge_event(store, c_code, ev)
                merged_cnt += 1
                if any(ev.get(k) is not None for k in ("c54", "cap", "eq", "int")):
                    comp_cnt += 1
        time.sleep(0.16)

    print(f"[INFO] TWSE ETFortune announcements: checked {len(ordered)}/{len(candidates)} -> {merged_cnt} events merged, {comp_cnt} with composition.")
    return merged_cnt, comp_cnt


def fetch_tpex_etf_announcements(
    store: Dict[str, Dict[str, Dict[str, Any]]],
    since_iso: str,
    max_details: int = 350,
    fill_historical_missing_pay: bool = True,
) -> Tuple[int, int]:
    """
    Fetch TPEx ETF Message Center (info.tpex.org.tw/api/etfMaInfo & etfMaInfoDetail):
    Captures ALL OTC / Bond / Active Bond / Balanced ETF upcoming announcements,
    exact payDates, actual dividend amounts, and official 4-item compositions.
    """
    api_list = "https://info.tpex.org.tw/api/etfMaInfo"
    api_det = "https://info.tpex.org.tw/api/etfMaInfoDetail"
    origin = "https://info.tpex.org.tw"
    referer = "https://info.tpex.org.tw/ETF/zh/announcement-list.html"

    arr = http_post_json(api_list, "type=distribution", timeout=20, referer=referer, origin=origin, source="TPEX_MA")
    if not isinstance(arr, list) or not arr:
        print("[WARN] TPEx etfMaInfo returned empty or failed.")
        return 0, 0

    # Collect (code, ex) pairs currently missing payDate so we can surgically backfill them even if older than since_iso
    missing_pay_by_code: Dict[str, List[dt.date]] = {}
    if fill_historical_missing_pay:
        for code, ev_map in store.items():
            for ex_str, ev in ev_map.items():
                if not ev.get("pay") and is_valid_iso_date(ex_str):
                    missing_pay_by_code.setdefault(code, []).append(dt.date.fromisoformat(ex_str))

    candidates: List[Tuple[str, str, str, bool, int]] = []  # (params, fund, ann_d, is_stage2, priority)
    seen_params: Set[str] = set()

    for row in arr:
        if not isinstance(row, dict):
            continue
        params = str(row.get("params") or "").strip()
        if not params or params in seen_params:
            continue
        seen_params.add(params)

        qs = urllib.parse.parse_qs(params)
        fund = (qs.get("fund") or [""])[0].strip().upper()
        ann_d = parse_roc_or_iso_date(row.get("date") or (qs.get("date") or [""])[0])
        if not fund or not ETF_CODE_RE.match(fund) or not ann_d:
            continue

        title_txt = clean_plain_text(str(row.get("subject") or ""))
        is_rel, is_stage2 = is_distribution_announcement_title(title_txt)
        if not is_rel:
            continue

        is_recent = ann_d >= since_iso
        needs_hist_pay = False
        if not is_recent and fund in missing_pay_by_code:
            try:
                ann_dt = dt.date.fromisoformat(ann_d)
                for ex_dt in missing_pay_by_code[fund]:
                    if -5 <= (ex_dt - ann_dt).days <= 30:
                        needs_hist_pay = True
                        break
            except ValueError:
                pass

        if not is_recent and not needs_hist_pay:
            continue

        # Skip if already completely populated (pay + div + comp for >=2023-10, or pay + div for older)
        req_comp = ann_d >= "2023-11-01"
        if has_complete_event_around(store, fund, ann_d, require_comp=req_comp):
            continue

        # Priority: 0 = recent stage-2, 1 = recent stage-1 (upcoming!), 2 = historical missing payDate
        prio = 0 if (is_recent and is_stage2) else (1 if is_recent else 2)
        candidates.append((params, fund, ann_d, is_stage2, prio))

    candidates.sort(key=lambda x: (x[4], x[2]), reverse=False)
    # Within each priority, newest first
    ordered: List[Tuple[str, str, str, bool, int]] = []
    for p_lvl in (0, 1, 2):
        sub = [c for c in candidates if c[4] == p_lvl]
        sub.sort(key=lambda x: x[2], reverse=True)
        ordered.extend(sub)
    ordered = ordered[:max_details]

    merged_cnt = 0
    comp_cnt = 0
    for params, fund, _ann_d, _is_s2, _prio in ordered:
        if BREAKER.is_tripped("TPEX_MA"):
            break
        det = http_post_json(api_det, params, timeout=16, referer=referer, origin=origin, source="TPEX_MA")
        if det:
            det_obj = det[0] if isinstance(det, list) and det else (det if isinstance(det, dict) else None)
            if isinstance(det_obj, dict):
                raw_txt = f"{det_obj.get('subject', '')}\n{det_obj.get('description', '')}"
                parsed = parse_announcement_detail_html(raw_txt, fallback_code=fund, src_tag="TPEX_ANN")
                if parsed:
                    c_code, ev = parsed
                    merge_event(store, c_code, ev)
                    merged_cnt += 1
                    if any(ev.get(k) is not None for k in ("c54", "cap", "eq", "int")):
                        comp_cnt += 1
        time.sleep(0.06)

    print(f"[INFO] TPEx ETF Message Center: checked {len(ordered)}/{len(candidates)} -> {merged_cnt} events merged, {comp_cnt} with composition.")
    return merged_cnt, comp_cnt


def enrich_from_div_composition_db(
    store: Dict[str, Dict[str, Dict[str, Any]]],
    div_comp_path: str,
) -> Tuple[int, int, int]:
    """Losslessly sync events, payDates, and 4-item compositions from etf_div_composition_db.json."""
    if not div_comp_path or not os.path.exists(div_comp_path):
        return 0, 0, 0
    try:
        with open(div_comp_path, "r", encoding="utf-8-sig") as f:
            cdb = json.load(f)
    except Exception as exc:
        print(f"[WARN] Failed reading {div_comp_path}: {exc}")
        return 0, 0, 0

    items = cdb.get("items") or {}
    added_events = 0
    filled_pay = 0
    filled_comp = 0

    for code, rows in items.items():
        cu = str(code).strip().upper()
        if not ETF_CODE_RE.match(cu) or not isinstance(rows, list):
            continue
        for r in rows:
            if not isinstance(r, dict):
                continue
            ex = parse_roc_or_iso_date(r.get("exDate"))
            amt = parse_float_safe(r.get("amt"))
            if not ex or amt is None or amt <= 0:
                continue

            prev = (store.get(cu) or {}).get(ex)
            was_new = prev is None
            had_pay = bool(prev and prev.get("pay"))
            had_comp = bool(prev and any(prev.get(k) is not None for k in ("c54", "cap", "eq", "int")))

            ev_in: Dict[str, Any] = {"ex": ex, "div": amt}
            pay_iso = parse_roc_or_iso_date(r.get("payDate"))
            if pay_iso and is_valid_pay_date(ex, pay_iso):
                ev_in["pay"] = pay_iso

            src_raw = str(r.get("source") or "")
            if "TPEX" in src_raw.upper():
                ev_in["src"] = "TPEX_ANN"
            elif "TWSE" in src_raw.upper():
                ev_in["src"] = "TWSE_ANN"

            p54c = parse_float_safe(r.get("p54c"))
            p_eq = parse_float_safe(r.get("pEq"))
            p_cap = parse_float_safe(r.get("pCap"))
            p_oth = parse_float_safe(r.get("pOther"))
            p_opt = parse_float_safe(r.get("optPremiumPct"))
            if all(v is not None for v in (p54c, p_eq, p_cap, p_oth)):
                s_pct = (p54c or 0.0) + (p_eq or 0.0) + (p_cap or 0.0) + (p_oth or 0.0)
                if 95.0 <= s_pct <= 105.0:
                    ev_in["c54"] = p54c
                    ev_in["eq"] = p_eq
                    ev_in["cap"] = p_cap
                    ev_in["int"] = p_oth
            if p_opt is not None and p_opt > 0:
                ev_in["optPremiumPct"] = round(float(p_opt), 2)

            merge_event(store, cu, ev_in)
            after = (store.get(cu) or {}).get(ex)
            if was_new and after:
                added_events += 1
            if not had_pay and after and after.get("pay"):
                filled_pay += 1
            if not had_comp and after and any(after.get(k) is not None for k in ("c54", "cap", "eq", "int")):
                filled_comp += 1

    print(f"[INFO] Synced from {div_comp_path}: +{added_events} events, +{filled_pay} payDates, +{filled_comp} compositions.")
    return added_events, filled_pay, filled_comp


def fetch_twse_twt48u_upcoming(store: Dict[str, Dict[str, Dict[str, Any]]]) -> int:
    """Fetch upcoming TWSE ex-dividend announcements via OpenAPI TWT48U_ALL (+ RWD fallback)."""
    added = 0
    data = http_get_json("https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL", timeout=18, source="TWSE_API")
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

    data2 = http_get_json(
        "https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json",
        timeout=18,
        referer="https://www.twse.com.tw/zh/announcement/ex-right/twt48u.html",
        source="TWSE_API",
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
    data = http_get_json("https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost", timeout=18, source="TPEX_API")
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
        timeout=18,
        referer="https://www.twse.com.tw/zh/products/securities/etf/products/div.html",
        source="TWSE_API",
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

    time.sleep(0.4)
    url2 = (
        f"https://www.twse.com.tw/rwd/zh/exRight/TWT49U"
        f"?startDate={year}0101&endDate={year}1231&response=json"
    )
    data2 = http_get_json(
        url2,
        timeout=18,
        referer="https://www.twse.com.tw/zh/announcement/ex-right/twt49u.html",
        source="TWSE_API",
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
    data = http_get_json(url, timeout=18, referer="https://www.tpex.org.tw/", source="TPEX_API")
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
    """Supplement ETFs that have ANY event missing payDate (prioritizing recent/missing-pay first)."""
    fm_token = os.environ.get("FINMIND_TOKEN", "").strip()
    missing_pay_targets: List[Tuple[str, str]] = []  # (latest_missing_ex, code)
    empty_targets: List[str] = []

    for code in sorted(all_codes):
        ev_map = store.get(code, {})
        if not ev_map:
            empty_targets.append(code)
            continue
        missing_exs = [ex for ex, ev in ev_map.items() if not ev.get("pay")]
        if missing_exs:
            missing_pay_targets.append((max(missing_exs), code))

    missing_pay_targets.sort(key=lambda x: x[0], reverse=True)
    targets = [c for _ex, c in missing_pay_targets] + empty_targets

    added = 0
    done = 0
    rate_limited = False
    for code in targets[:max_requests]:
        if BREAKER.is_tripped("FINMIND"):
            break
        # Query earliest missing ex-date (or start_date) so historical missing payDates are also covered
        ev_map = store.get(code, {})
        miss_exs = [ex for ex, ev in ev_map.items() if not ev.get("pay")]
        q_start = min(start_date, min(miss_exs)) if miss_exs else start_date

        url = (
            "https://api.finmindtrade.com/api/v4/data"
            f"?dataset=TaiwanStockDividend&data_id={urllib.parse.quote(code)}&start_date={q_start}"
        )
        if fm_token:
            url += f"&token={urllib.parse.quote(fm_token)}"
        data = http_get_json(url, timeout=14, source="FINMIND")
        done += 1
        if data is None:
            time.sleep(0.4)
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
        time.sleep(0.25)
    print(f"[INFO] FinMind supplement checked {done}/{len(targets)} missing/no-payDate ETFs -> {added} events merged (rate_limited={rate_limited}).")
    return added


def main() -> int:
    parser = argparse.ArgumentParser(description="Build/update full-history etf_div_calendar.json")
    parser.add_argument("--out", default="etf_div_calendar.json", help="Output JSON path")
    parser.add_argument("--scale", default="etf_scale_db.json", help="Path to etf_scale_db.json")
    parser.add_argument("--holdings", default="etf_holdings_db.json", help="Path to etf_holdings_db.json")
    parser.add_argument("--nav-comp", default="etf_nav_comp_db.json", help="Path to etf_nav_comp_db.json")
    parser.add_argument("--div-comp", default="etf_div_composition_db.json", help="Path to etf_div_composition_db.json")
    parser.add_argument("--full-backfill", action="store_true", help="Force full 2020-present backfill")
    parser.add_argument("--start-year", type=int, default=2020, help="Earliest year for backfill")
    args = parser.parse_args()

    now_tw = dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))
    cur_year = now_tw.year

    all_codes = collect_etf_codes(args.scale, args.holdings, args.nav_comp, args.div_comp)
    store, cleaned_bad_pay = load_existing_calendar(args.out)
    existing_count = len(store)
    is_first_run = existing_count < 20

    if args.full_backfill or is_first_run:
        years = list(range(args.start_year, cur_year + 2))
        fm_start = f"{args.start_year}-01-01"
        fm_budget = 450
        ann_pages = 160
        ann_details = 950
        tpex_since = f"{args.start_year}-01-01"
        tpex_budget = 1200
        print(f"[MODE] Full backfill ({years[0]}..{years[-1]}), existing={existing_count}, catalog={len(all_codes)}, cleaned_bad_pay={cleaned_bad_pay}")
    else:
        years = [cur_year - 1, cur_year, cur_year + 1]
        fm_start = f"{cur_year - 1}-01-01"
        fm_budget = 180
        ann_pages = 35
        ann_details = 260
        tpex_since = (now_tw.date() - dt.timedelta(days=120)).isoformat()
        tpex_budget = 350
        print(f"[MODE] Incremental update ({years[0]}..{years[-1]}), existing={existing_count}, catalog={len(all_codes)}, cleaned_bad_pay={cleaned_bad_pay}")

    # 1. Historical & current year TWSE + TPEx
    for y in years:
        twse_cnt = fetch_twse_etf_div_year(y, store)
        time.sleep(0.5)
        tpex_cnt = fetch_tpex_exright_year(y, store)
        time.sleep(0.5)
        print(f"  Year {y}: TWSE={twse_cnt}, TPEx={tpex_cnt}")

    # 2. Upcoming ex-dividend announcements (TWT48U_ALL + TPEx prepost)
    up_twse = fetch_twse_twt48u_upcoming(store)
    up_tpex = fetch_tpex_prepost_upcoming(store)
    print(f"[INFO] Upcoming ex-dividend announcements: TWSE(TWT48U)={up_twse}, TPEx(prepost)={up_tpex}")

    # 3. Local official composition DB sync (instant, lossless, fills 234 ETFs' payDate + composition)
    enrich_from_div_composition_db(store, args.div_comp)

    # 4. TWSE ETF e添富 & TPEx ETF 訊息中心 announcements (upcoming Stage-1/2 + exact payDate + composition)
    fetch_twse_etf_announcements_composition(store, max_pages=ann_pages, max_details=ann_details)
    fetch_tpex_etf_announcements(store, since_iso=tpex_since, max_details=tpex_budget, fill_historical_missing_pay=True)

    # 5. FinMind supplement for ETFs still missing events or missing payDate
    backfill_finmind_for_missing(all_codes, store, fm_start, max_requests=fm_budget)

    # 6. Final validation & serialization
    items_out: Dict[str, Dict[str, Any]] = {}
    total_events = 0
    comp_etfs = 0
    missing_pay_cnt = 0

    for code in sorted(store.keys()):
        valid_evs: List[Dict[str, Any]] = []
        for ev in store[code].values():
            ex = str(ev.get("ex") or "")
            if not is_valid_iso_date(ex):
                continue
            pay = str(ev.get("pay") or "")
            if pay and not is_valid_pay_date(ex, pay):
                ev = dict(ev)
                ev.pop("pay", None)
                pay = ""
            div_v = parse_float_safe(ev.get("div"))
            if not ev.get("pending") and (div_v is None or div_v <= 0):
                continue
            if not pay:
                missing_pay_cnt += 1
            valid_evs.append(ev)

        evs = sorted(valid_evs, key=lambda x: x.get("ex", ""), reverse=True)
        if not evs:
            continue
        if any(any(ev.get(k) is not None for k in ("c54", "cap", "eq", "int")) for ev in evs):
            comp_etfs += 1
        items_out[code] = {"events": evs}
        total_events += len(evs)

    if existing_count > 20 and len(items_out) < existing_count:
        raise RuntimeError(f"Safety check failed: output ETFs ({len(items_out)}) < existing ({existing_count}); aborting write!")

    output = {
        "updatedAt": now_tw.strftime("%Y-%m-%d %H:%M"),
        "source": "TWSE+TWT48U+ETFortune+TPEx+TPExMaInfo+DivComp+FinMind",
        "totalEtfs": len(items_out),
        "totalEvents": total_events,
        "compEtfs": comp_etfs,
        "items": items_out,
    }

    payload_str = json.dumps(output, ensure_ascii=False, separators=(",", ":"))
    if len(payload_str) < 500:
        raise RuntimeError(f"Safety check failed: output JSON size ({len(payload_str)} bytes) abnormally small!")

    with open(args.out, "w", encoding="utf-8") as f:
        f.write(payload_str)

    size_kb = os.path.getsize(args.out) / 1024.0
    print(f"[OK] Saved {args.out}: {len(items_out)} ETFs, {total_events} events, {comp_etfs} ETFs with composition, {missing_pay_cnt} missing payDate ({size_kb:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
