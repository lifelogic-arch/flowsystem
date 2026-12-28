#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FlowSystem Stage 1 外掛爬蟲 v2.6（Playwright 無頭瀏覽器引擎 — 9 大投信全通版）：
台灣 9 大投信 ETF 淨值組成（基本面額 A / 收益平準金 B / 資本損益平準金 C）
部署路徑：scripts/update_etf_nav_comp.py
輸出檔案：etf_nav_comp_db.json（位於倉庫根目錄）

v2.6 針對最後 2 家（元大、國泰）精修：
  1. 元大投信：網頁已成功載入（hasB=True, hasC=True），但採用 <div> 橫向排版而非 <table>；
     新增「A+B+C=淨值 恆等式列解析器」，直接從日期列精準反推 (A, B, C, NAV)，一次打通 0056/00713/00850/00940/00679B。
  2. 國泰投信：針對 Akamai 防火牆回傳 Access Denied，加入反機器人指紋隱藏（webdriver=undefined）、
     完整瀏覽器標頭與 1.5 秒禮貌間隔，並支援自動重試一次。
  3. 群益、復華、富邦、中信、凱基、統一、大華銀（7 家 17 檔）維持 100% 命中配置不動。
"""

import argparse
import datetime
import json
import os
import re
import sys
import ssl
import time
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TW_TZ = datetime.timezone(datetime.timedelta(hours=8))

STAGE1_PROVIDERS: Dict[str, Dict[str, Any]] = {
    "yuanta": {
        "name": "元大投信",
        "targets": [
            ("0056", "元大高股息", "https://www.yuantafunds.com/myfund/information/1084"),
            ("00713", "元大台灣高息低波", "https://www.yuantafunds.com/myfund/information/1164"),
            ("00850", "元大臺灣ESG永續", "https://www.yuantafunds.com/myfund/information/1198"),
            ("00940", "元大台灣價值高息", "https://www.yuantafunds.com/myfund/information/1245"),
            ("00679B", "元大美債20年", "https://www.yuantafunds.com/myfund/information/1151"),
        ],
        "wait_text": "收益平準金",
        "allow_http_fallback": True,
    },
    "cathay": {
        "name": "國泰投信",
        "targets": [
            ("00878", "國泰永續高股息", "https://www.cathaysite.com.tw/ETF/detail/ECN?tab=etf2"),
            ("00881", "國泰台灣5G+", "https://www.cathaysite.com.tw/ETF/detail/EGO?tab=etf2"),
            ("00922", "國泰台灣領袖50", "https://www.cathaysite.com.tw/ETF/detail/ELC?tab=etf2"),
            ("00687B", "國泰20年美債", "https://www.cathaysite.com.tw/ETF/detail/EA8?tab=etf2"),
            ("00933B", "國泰10Y+金融債", "https://www.cathaysite.com.tw/ETF/detail/EDT?tab=etf2"),
            ("00725B", "國泰投資級公司債", "https://www.cathaysite.com.tw/ETF/detail/EAJ?tab=etf2"),
        ],
        "click_texts": ["查看", "淨值組成"],
        "delay": 1.6,
        "allow_http_fallback": True,
    },
    "capital": {
        "name": "群益投信",
        "targets": [
            ("00919", "群益台灣精選高息", "https://www.capitalfund.com.tw/etf/product/detail/00919/nav"),
            ("00923", "群益台ESG低碳50", "https://www.capitalfund.com.tw/etf/product/detail/00923/nav"),
            ("00946", "群益科技高息成長", "https://www.capitalfund.com.tw/etf/product/detail/00946/nav"),
            ("00937B", "群益ESG投等債20+", "https://www.capitalfund.com.tw/etf/product/detail/00937B/nav"),
        ],
        "click_texts": ["淨值組成", "基金淨值組成"],
    },
    "fhtrust": {
        "name": "復華投信",
        "targets": [
            ("00929", "復華台灣科技優息", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF21"),
            ("00712", "復華富時不動產", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF07"),
            ("00758B", "復華能源債", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF10"),
        ],
        "click_texts": ["淨值組成"],
    },
    "fubon": {
        "name": "富邦投信",
        "targets": [
            ("00900", "富邦特選高股息30", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00900"),
            ("006208", "富邦台50", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=006208"),
            ("00692", "富邦公司治理", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00692"),
            ("00740B", "富邦全球投等債", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00740B"),
        ],
        "click_selectors": [
            "tbody a:has-text('淨值組成')",
            "tbody button:has-text('淨值組成')",
            "td a:has-text('淨值組成')",
            "td button:has-text('淨值組成')",
            "a:has-text('淨值組成')",
        ],
    },
    "ctbc": {
        "name": "中國信託投信",
        "targets": [
            ("00934", "中信成長高股息", "https://www.ctbcinvestments.com.tw/Etf/93150242"),
            ("00948B", "中信優息投資級債", "https://www.ctbcinvestments.com.tw/Etf/93218545"),
        ],
        "click_texts": ["基金淨值", "淨值組成"],
    },
    "kgi": {
        "name": "凱基投信",
        "targets": [
            ("00915", "凱基優選高股息30", "https://www.kgifund.com.tw/Fund/Detail?fundID=J015"),
            ("00945B", "凱基美國非投等債", "https://www.kgifund.com.tw/Fund/Detail?fundID=J018"),
        ],
        "click_selectors": [
            "a:has-text('淨值組成')",
            "button:has-text('淨值組成')",
            "span:has-text('淨值組成')",
        ],
        "click_texts": ["淨值組成"],
    },
    "ezmoney": {
        "name": "統一投信",
        "targets": [
            ("00939", "統一台灣高息動能", "https://www.ezmoney.com.tw/ETF/Fund/Info?fundCode=46YTW"),
        ],
        "click_texts": ["淨值走勢", "淨值組成"],
    },
    "uob": {
        "name": "大華銀投信",
        "targets": [
            ("00918", "大華優利高填息30", "https://www.uobam.com.tw/fund/etf/88329556"),
        ],
        "click_texts": ["淨值組成", "基金淨值"],
    },
}

DOM_TABLE_EXTRACTOR_JS = r"""
() => {
  const cleanNum = (s) => {
    if (s == null) return null;
    const t = String(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    if (!t) return null;
    const v = parseFloat(t[0]);
    return Number.isFinite(v) ? v : null;
  };
  const findDate = (s) => {
    const m = String(s || '').match(/202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2}/);
    return m ? m[0] : '';
  };

  const tables = Array.from(document.querySelectorAll('table'));
  for (const tbl of tables) {
    const rows = Array.from(tbl.querySelectorAll('tr')).map(tr =>
      Array.from(tr.querySelectorAll('th, td')).map(c => (c.innerText || '').replace(/\s+/g, ' ').trim())
    ).filter(r => r.length >= 2);
    if (rows.length < 2) continue;

    for (let hi = 0; hi < Math.min(3, rows.length - 1); hi++) {
      const hdr = rows[hi];
      let dateCol = -1, faceCol = -1, bCol = -1, cCol = -1, navCol = -1;
      hdr.forEach((h, idx) => {
        if (dateCol < 0 && /日期/.test(h)) dateCol = idx;
        if (faceCol < 0 && /(基本面額|發行面額|面額|\(A\))/.test(h)) faceCol = idx;
        if (bCol < 0 && /(收益平準金|\(B\))/.test(h)) bCol = idx;
        if (cCol < 0 && /(資本.*平準金|\(C\))/.test(h)) cCol = idx;
        if (navCol < 0 && /(基金淨值|每單位淨值|淨值)/.test(h) && !/組成/.test(h)) navCol = idx;
      });
      if (bCol >= 0 || cCol >= 0) {
        for (let ri = hi + 1; ri < rows.length; ri++) {
          const r = rows[ri];
          const shift = (dateCol < 0 && findDate(r[0]) && r.length > hdr.length) ? 1 : 0;
          const fIdx = faceCol >= 0 ? faceCol + shift : -1;
          const bIdx = bCol >= 0 ? bCol + shift : -1;
          const cIdx = cCol >= 0 ? cCol + shift : -1;
          const nIdx = navCol >= 0 ? navCol + shift : (shift === 1 && cIdx >= 0 && r.length > cIdx + 1 ? cIdx + 1 : -1);
          const b = bIdx >= 0 ? cleanNum(r[bIdx]) : null;
          const c = cIdx >= 0 ? cleanNum(r[cIdx]) : null;
          if (b !== null || c !== null) {
            return {
              mode: 'h-table',
              face: fIdx >= 0 ? cleanNum(r[fIdx]) : null,
              b,
              c,
              nav: nIdx >= 0 ? cleanNum(r[nIdx]) : null,
              date: dateCol >= 0 ? findDate(r[dateCol]) : findDate(r.join(' '))
            };
          }
        }
      }
    }

    let kvFace = null, kvB = null, kvC = null, kvNav = null, kvDate = '';
    for (const r of rows) {
      const k = r[0];
      const vStr = r[1] || '';
      if (!kvDate) kvDate = findDate(r.join(' '));
      if (kvFace === null && /(基本面額|發行面額|面額|\(A\))/.test(k)) kvFace = cleanNum(vStr);
      if (kvB === null && /(收益平準金|\(B\))/.test(k)) kvB = cleanNum(vStr);
      if (kvC === null && /(資本.*平準金|\(C\))/.test(k)) kvC = cleanNum(vStr);
      if (kvNav === null && /(基金淨值|每單位淨值|淨值)/.test(k)) kvNav = cleanNum(vStr);
    }
    if (kvB !== null || kvC !== null) {
      return { mode: 'v-table', face: kvFace, b: kvB, c: kvC, nav: kvNav, date: kvDate };
    }
  }
  return null;
}
"""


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


def extract_comp_by_identity(text: str) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    """
    針對元大等 <div> 橫向排版頁面：
    從每個日期（202x/MM/DD）後方的數字序列中，先移除百分比（%），再利用會計恆等式
    A(基本面額) + B(收益平準金) + C(資本損益平準金) = 淨值 進行精準數學驗證，
    支援 [NAV, A, B, C] 與 [A, B, C, NAV] 兩種欄位順序（含 0050 非整數面額）。
    """
    if not text or ("收益平準金" not in text):
        return None
    clean = re.sub(r"\s+", " ", text)
    valid_faces = {10.0, 15.0, 20.0, 25.0, 30.0, 35.0, 40.0, 50.0}

    for m in re.finditer(r"(202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2})", clean):
        dt = normalize_date(m.group(1))
        chunk = clean[m.end(): m.end() + 240]
        # 先完整移除百分比（如 67.84%）、註解（如 (註1)）與日期，避免誤抓雜訊數字
        chunk_no_pct = re.sub(r"-?\d+(?:\.\d+)?\s*%", " ", chunk)
        chunk_no_pct = re.sub(r"[\(（]\s*註\s*\d+\s*[\)）]", " ", chunk_no_pct)
        chunk_no_pct = re.sub(r"202[0-9][-/\.]\d{1,2}[-/\.]\d{1,2}", " ", chunk_no_pct)
        nums = [float(x) for x in re.findall(r"(?<![A-Za-z0-9\.])(-?\d+\.\d+|-?\d+)(?![A-Za-z0-9\.])", chunk_no_pct)]
        if len(nums) < 4:
            continue
        # 滑動視窗前 3 個起點，嚴格驗證 A + B + C = NAV 恆等式
        for i in range(min(3, len(nums) - 3)):
            n0, n1, n2, n3 = nums[i], nums[i + 1], nums[i + 2], nums[i + 3]
            # 模式 1：[NAV, A, B, C]（例如 38.97, 25.00, 4.82, 9.15）
            if 5.0 <= n1 <= 100.0 and n0 > 1.0 and abs((n1 + n2 + n3) - n0) <= 0.05 and abs(n2) <= 200 and abs(n3) <= 500:
                return (n1, n2, n3, n0, dt)
            # 模式 2：[A, B, C, NAV]（例如 25.00, 4.82, 9.15, 38.97）
            if 5.0 <= n0 <= 100.0 and n3 > 1.0 and abs((n0 + n1 + n2) - n3) <= 0.05 and abs(n1) <= 200 and abs(n2) <= 500:
                return (n0, n1, n2, n3, dt)
    return None

def extract_comp_from_text(text: str) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    if not text:
        return None
    # 先嘗試 A+B+C=NAV 恆等式列解析（對元大 <div> 橫向列表最精準）
    by_id = extract_comp_by_identity(text)
    if by_id:
        return by_id

    clean = re.sub(r"\s+", " ", text)

    def find_num(patterns: List[str]) -> Optional[float]:
        for pat in patterns:
            m = re.search(pat, clean)
            if m:
                v = parse_float(m.group(1))
                if v is not None and -500.0 <= v <= 5000.0:
                    return v
        return None

    # 先優先匹配精準標籤格式 (A)... (B)... (C)...（元大/國泰專用，避開前段說明文）
    # 第二層保留 v2.4 寬鬆匹配（群益/中信/凱基/統一專用，支援標籤與數字間夾雜單位或字元）
    face = find_num([
        r"\(A\)\s*(?:基本面額|基金面額|發行面額|面額)(?:\([^)]*\)|（[^）]*）)?\s*[:：]?\s*(\d+(?:\.\d+)?)",
        r"(?:\(A\)\s*)?(?:基本面額|基金面額|發行面額|面額)(?:\([^)]*\)|（[^）]*）)?(?![｣」』、])[^0-9\-]{0,20}(\d+(?:\.\d+)?)",
    ])
    inc_b = find_num([
        r"\+?\(B\)\s*收益平準金(?:\([^)]*\)|（[^）]*）)?\s*[:：]?\s*(-?\d+(?:\.\d+)?)",
        r"(?:\+?\(B\)\s*)?收益平準金(?:\([^)]*\)|（[^）]*）)?(?![｣」』、])[^0-9\-]{0,25}(-?\d+(?:\.\d+)?)",
    ])
    cap_c = find_num([
        r"\+?\(C\)\s*資本(?:損益)?平準金(?:\([^)]*\)|（[^）]*）)?\s*[:：]?\s*(-?\d+(?:\.\d+)?)",
        r"(?:\+?\(C\)\s*)?資本(?:損益)?平準金(?:\([^)]*\)|（[^）]*）)?(?![｣」』、])[^0-9\-]{0,25}(-?\d+(?:\.\d+)?)",
    ])
    nav = find_num([
        r"=?\s*基金淨值(?:\(元\))?(?:\s*\(?A\)?\s*\+\s*\(?B\)?\s*\+\s*\(?C\)?)?\s*[:：]?\s*(\d+(?:\.\d+)?)",
        r"(?:=?\s*基金每單位淨值|=?\s*每單位淨值|=?\s*基金淨值(?:\(元\))?(?:\s*\(A\)\+\(B\)\+\(C\))?|最新淨值)[^0-9\-]{0,25}(\d+(?:\.\d+)?)",
    ])

    dt_m = re.search(r"(202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2})", clean)
    dt = normalize_date(dt_m.group(1)) if dt_m else tw_today_str()

    if inc_b is None and cap_c is None:
        return None
    if inc_b is not None and abs(inc_b) > 200:
        inc_b = None
    if cap_c is not None and abs(cap_c) > 500:
        cap_c = None
    if inc_b is None and cap_c is None:
        return None
    if nav is None and face is not None and inc_b is not None and cap_c is not None:
        nav = round(face + inc_b + cap_c, 4)
    return (face, inc_b, cap_c, nav, dt)


def scan_json_for_comp(obj: Any) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    if isinstance(obj, list):
        for item in obj[:10]:
            found = scan_json_for_comp(item)
            if found:
                return found
        return None
    if not isinstance(obj, dict):
        return None

    inc_b = None
    cap_c = None
    face = None
    nav = None
    dt_raw = None

    for k, v in obj.items():
        kl = str(k).lower()
        if any(tok in kl for tok in ("incomeequal", "incomebuf", "revequal", "收益平準")):
            val = parse_float(v)
            if val is not None and abs(val) <= 200:
                inc_b = val
        elif any(tok in kl for tok in ("capitalequal", "capbuf", "capequal", "資本損益平準", "資本平準")):
            val = parse_float(v)
            if val is not None and abs(val) <= 500:
                cap_c = val
        elif any(tok in kl for tok in ("facevalue", "parvalue", "基本面額", "面額")):
            val = parse_float(v)
            if val is not None and 1 <= val <= 500:
                face = val
        elif kl in ("nav", "netvalue", "unitnav", "淨值"):
            val = parse_float(v)
            if val is not None and 1 <= val <= 5000:
                nav = val
        elif any(tok in kl for tok in ("navdate", "tradedate", "date", "日期")) and isinstance(v, str):
            if re.search(r"202[4-9]", v):
                dt_raw = v

    if inc_b is not None or cap_c is not None:
        return (face, inc_b, cap_c, nav, normalize_date(dt_raw))

    for v in obj.values():
        if isinstance(v, (dict, list)):
            found = scan_json_for_comp(v)
            if found:
                return found
    return None


def parse_single_page(pg: Any) -> Tuple[Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]], str]:
    try:
        dom_res = pg.evaluate(DOM_TABLE_EXTRACTOR_JS)
        if dom_res and (dom_res.get("b") is not None or dom_res.get("c") is not None):
            b_v = parse_float(dom_res.get("b"))
            c_v = parse_float(dom_res.get("c"))
            if (b_v is not None and abs(b_v) <= 200) or (c_v is not None and abs(c_v) <= 500):
                return (
                    parse_float(dom_res.get("face")),
                    b_v,
                    c_v,
                    parse_float(dom_res.get("nav")),
                    normalize_date(dom_res.get("date")),
                ), ""
    except Exception:
        pass

    body_text = ""
    try:
        body_text = pg.inner_text("body")
        parsed = extract_comp_from_text(body_text)
        if parsed:
            return parsed, ""
    except Exception:
        pass
    return None, body_text



def fetch_http_fallback(url: str, code: str, name: str) -> Optional[Dict[str, Any]]:
    """SSR 頁面（如元大理財網、國泰 ETF 詳情頁）直連 HTTP 備援，繞過無頭瀏覽器指紋阻擋。"""
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
    }
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=20, context=ctx) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
        if "access denied" in raw.lower()[:600]:
            return None
        text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", raw)
        text = re.sub(r"(?s)<[^>]+>", " ", text)
        text = re.sub(r"&nbsp;", " ", text)
        parsed = extract_comp_from_text(text)
        if not parsed:
            return None
        face, inc_b, cap_c, nav, dt = parsed
        return {
            "code": code,
            "name": name,
            "date": dt,
            "nav": round(nav, 4) if nav is not None else None,
            "face": round(face, 4) if face is not None else None,
            "incomeBuf": round(inc_b, 4) if inc_b is not None else None,
            "capBuf": round(cap_c, 4) if cap_c is not None else None,
        }
    except Exception:
        return None

def scrape_target_with_playwright(
    context: Any,
    page: Any,
    code: str,
    name: str,
    url: str,
    click_texts: List[str],
    click_selectors: List[str],
    wait_text: str = "",
) -> Tuple[Optional[Dict[str, Any]], str]:
    intercepted: List[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]] = []

    def handle_response(resp: Any) -> None:
        try:
            ct = (resp.headers or {}).get("content-type", "")
            if "json" not in ct.lower() or resp.status != 200:
                return
            found = scan_json_for_comp(resp.json())
            if found:
                intercepted.append(found)
        except Exception:
            pass

    page.on("response", handle_response)
    extra_pages: List[Any] = []
    try:
        for attempt in range(2):
            page.goto(url, wait_until="domcontentloaded", timeout=30000)
            try:
                page.wait_for_load_state("networkidle", timeout=10000)
            except Exception:
                pass
            title_check = (page.title() or "").lower()
            if "access denied" in title_check and attempt == 0:
                page.wait_for_timeout(2500)
                continue
            break

        if wait_text:
            try:
                page.wait_for_selector(f"text={wait_text}", timeout=7000)
            except Exception:
                pass
        page.wait_for_timeout(1800)

        before_pages = len(context.pages)

        for sel in click_selectors:
            try:
                loc = page.locator(sel).first
                if loc.is_visible(timeout=2000):
                    loc.click(timeout=2500)
                    page.wait_for_timeout(1800)
                    break
            except Exception:
                continue

        for kw in click_texts:
            for tag_sel in (
                f"button:has-text('{kw}')",
                f"a:has-text('{kw}')",
                f"[role='tab']:has-text('{kw}')",
            ):
                try:
                    loc = page.locator(tag_sel).first
                    if loc.is_visible(timeout=1200):
                        loc.click(timeout=2000)
                        page.wait_for_timeout(1400)
                        break
                except Exception:
                    continue

        if len(context.pages) > before_pages:
            extra_pages = context.pages[before_pages:]

        parsed: Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]] = None
        if intercepted:
            parsed = intercepted[0]

        if not parsed and extra_pages:
            for ep in extra_pages:
                try:
                    ep.wait_for_load_state("domcontentloaded", timeout=6000)
                    ep.wait_for_timeout(1000)
                    p_res, _ = parse_single_page(ep)
                    if p_res:
                        parsed = p_res
                        break
                except Exception:
                    continue

        body_text = ""
        if not parsed:
            parsed, body_text = parse_single_page(page)

        if not parsed:
            try:
                title = (page.title() or "")[:40]
                has_b = "收益平準金" in body_text
                has_c = ("資本平準金" in body_text) or ("資本損益平準金" in body_text)
                dbg = f"title={title!r}, hasB={has_b}, hasC={has_c}"
            except Exception:
                dbg = "debug unavailable"
            return None, dbg

        face, inc_b, cap_c, nav, dt = parsed
        return {
            "code": code,
            "name": name,
            "date": dt,
            "nav": round(nav, 4) if nav is not None else None,
            "face": round(face, 4) if face is not None else None,
            "incomeBuf": round(inc_b, 4) if inc_b is not None else None,
            "capBuf": round(cap_c, 4) if cap_c is not None else None,
        }, ""
    finally:
        for ep in extra_pages:
            try:
                ep.close()
            except Exception:
                pass
        try:
            page.remove_listener("response", handle_response)
        except Exception:
            pass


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
        "version": "1.1",
        "stage": "Stage 1 (9 大投信 · Playwright v2.6)",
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
        "source": row.get("source") or "playwright_official",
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
    parser = argparse.ArgumentParser(description="FlowSystem Stage 1 v2.6: 9 大投信 ETF 淨值組成 Playwright 爬蟲")
    parser.add_argument("--providers", default="ALL", help="指定投信代碼（逗號分隔）或 ALL")
    parser.add_argument("--output", default="etf_nav_comp_db.json", help="輸出 JSON 檔案路徑")
    parser.add_argument("--manual-set", action="append", default=[], help="手動補登單筆：CODE,B,C[,FACE[,NAV[,DATE]]]")
    args = parser.parse_args()

    today = tw_today_str()
    db = load_existing_db(args.output)
    db["version"] = "1.1"
    db["stage"] = "Stage 1 (9 大投信 · Playwright v2.6)"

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

    if selected:
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            print("[ERR] 尚未安裝 playwright，請執行 pip install playwright && python -m playwright install chromium")
            with open(args.output, "w", encoding="utf-8") as f:
                json.dump(db, f, ensure_ascii=False, indent=2)
            return 0

        with sync_playwright() as p:
            launch_args = [
                "--disable-blink-features=AutomationControlled",
                "--no-sandbox",
                "--disable-dev-shm-usage",
            ]
            browser = None
            for ch in ("msedge", "chrome", None):
                try:
                    kwargs = {"headless": True, "args": launch_args}
                    if ch:
                        kwargs["channel"] = ch
                    browser = p.chromium.launch(**kwargs)
                    if ch:
                        print(f"[INFO] 使用系統內建瀏覽器引擎：{ch}")
                    break
                except Exception:
                    continue
            if browser is None:
                browser = p.chromium.launch(headless=True, args=launch_args)

            # 取得瀏覽器原生真實 UA，僅移除 HeadlessChrome 字樣（避免 UA 與 TLS 指紋不一致被 Akamai 阻擋）
            tmp_ctx = browser.new_context(ignore_https_errors=True)
            tmp_page = tmp_ctx.new_page()
            native_ua = tmp_page.evaluate("() => navigator.userAgent")
            tmp_ctx.close()
            clean_ua = native_ua.replace("HeadlessChrome", "Chrome")

            context = browser.new_context(
                user_agent=clean_ua,
                locale="zh-TW",
                timezone_id="Asia/Taipei",
                viewport={"width": 1366, "height": 900},
                ignore_https_errors=True,
                extra_http_headers={
                    "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
                },
            )
            # 隱藏自動化 webdriver 指紋（降低國泰 Akamai Access Denied 機率）
            context.add_init_script(
                "Object.defineProperty(navigator, 'webdriver', { get: () => undefined });"
            )
            page = context.new_page()

            for pid in selected:
                if pid not in STAGE1_PROVIDERS:
                    print(f"[SKIP] 未知的投信代碼：{pid}")
                    continue
                meta = STAGE1_PROVIDERS[pid]
                pname = meta["name"]
                click_texts = meta.get("click_texts", [])
                click_selectors = meta.get("click_selectors", [])
                wait_text = meta.get("wait_text", "")
                delay_sec = float(meta.get("delay", 0.5))
                prev_p = db["providers"].get(pid, {})
                print(f"-> 正在以 Chromium 抓取 [{pname}] ({pid}) ...")
                fetched_for_provider: List[Dict[str, Any]] = []
                last_err_msg = ""

                allow_http = bool(meta.get("allow_http_fallback", False))
                for code, name, url in meta["targets"]:
                    try:
                        row, dbg = scrape_target_with_playwright(
                            context, page, code, name, url, click_texts, click_selectors, wait_text
                        )
                        if not row and allow_http:
                            row = fetch_http_fallback(url, code, name)
                            if row:
                                row["source"] = f"{pid}_http_ssr"
                        if row:
                            row["provider"] = pid
                            row["providerName"] = pname
                            row["source"] = row.get("source") or f"{pid}_playwright"
                            merge_item(db, row)
                            fetched_for_provider.append(row)
                            print(f"   [HIT] {code} {name} => B={row['incomeBuf']}, C={row['capBuf']} ({row['date']})")
                        else:
                            print(f"   [MISS] {code} {name} 未擷取到 B/C（{dbg}）")
                    except Exception as exc:
                        last_err_msg = str(exc)[:100]
                        print(f"   [ERR] {code} {name} 抓取異常：{last_err_msg}")
                    time.sleep(delay_sec)

                if fetched_for_provider:
                    db["providers"][pid] = {
                        "name": pname,
                        "status": "ok",
                        "updatedAt": today,
                        "count": len(fetched_for_provider),
                        "error": "",
                    }
                    total_ok += 1
                    print(f"   [OK] {pname} 成功更新 {len(fetched_for_provider)} 檔")
                else:
                    db["providers"][pid] = {
                        "name": pname,
                        "status": "error",
                        "updatedAt": prev_p.get("updatedAt", ""),
                        "count": prev_p.get("count", 0),
                        "error": f"{today} Playwright 未擷取到淨值組成（{last_err_msg or '頁面結構差異或防爬阻擋'}），已保留舊資料",
                    }
                    total_err += 1
                    print(f"   [WARN] {pname} 未取得新資料，已保留舊資料並標記需手動補登")

            browser.close()

    db["updatedAt"] = today
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)

    print(f"=== 完成：{args.output}（成功 {total_ok} 家 / 待手動或異常 {total_err} 家 / 累計收錄 {len(db['items'])} 檔）===")
    return 0


if __name__ == "__main__":
    sys.exit(main())