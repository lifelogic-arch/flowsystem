#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FlowSystem Stage 1 外掛爬蟲 v2.1（Playwright Chromium 無頭瀏覽器引擎）：
台灣 9 大投信 ETF 淨值組成（基本面額 A / 收益平準金 B / 資本損益平準金 C）
部署路徑：scripts/update_etf_nav_comp.py
輸出檔案：etf_nav_comp_db.json（位於倉庫根目錄）

v2.1 精修重點：
  1. 修正中信 (00934)、凱基 (00915)、統一 (00939)、大華銀 (00918) 的實際官網內部代碼 URL。
  2. 修正富邦「淨值組成」點擊選擇器，避開 <th> 表頭，改精準點擊第一列可互動的 <a>/<button>/<span>。
  3. 針對元大 SPA 頁面增加「收益平準金」文字出現等待機制，提升 0056 / 00850 / 00940 命中率。
"""

import argparse
import datetime
import json
import os
import re
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TW_TZ = datetime.timezone(datetime.timedelta(hours=8))

# 階段一：9 大投信與實證官方淨值組成頁面配置
STAGE1_PROVIDERS: Dict[str, Dict[str, Any]] = {
    "yuanta": {
        "name": "元大投信",
        "targets": [
            ("0056", "元大高股息", "https://www.yuantaetfs.com/product/detail/0056/Composition"),
            ("00713", "元大台灣高息低波", "https://www.yuantaetfs.com/product/detail/00713/Composition"),
            ("00850", "元大臺灣ESG永續", "https://www.yuantaetfs.com/product/detail/00850/Composition"),
            ("00940", "元大台灣價值高息", "https://www.yuantaetfs.com/product/detail/00940/Composition"),
            ("0050", "元大台灣50", "https://www.yuantaetfs.com/product/detail/0050/Composition"),
            ("00679B", "元大美債20年", "https://www.yuantaetfs.com/product/detail/00679B/Composition"),
        ],
        "wait_text": "收益平準金",
    },
    "cathay": {
        "name": "國泰投信",
        "targets": [
            ("00878", "國泰永續高股息", "https://www.cathaysite.com.tw/fund-details/ECN?tab=net_worth"),
            ("00881", "國泰台灣5G+", "https://www.cathaysite.com.tw/fund-details/EGO?tab=net_worth"),
            ("00922", "國泰台灣領袖50", "https://www.cathaysite.com.tw/fund-details/ELC?tab=net_worth"),
            ("00687B", "國泰20年美債", "https://www.cathaysite.com.tw/fund-details/EBU?tab=net_worth"),
            ("00933B", "國泰10Y+金融債", "https://www.cathaysite.com.tw/fund-details/EBF?tab=net_worth"),
        ],
        "click_texts": ["查看", "淨值組成"],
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
            ("00712", "復華富時不動產", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF01"),
            ("00768B", "復華20年美債", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF12"),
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
            "a:has-text('淨值組成')",
        ],
    },
    "ctbc": {
        "name": "中國信託投信",
        "targets": [
            ("00934", "中信成長高股息", "https://www.ctbcinvestments.com.tw/Etf/93150242"),
        ],
        "click_texts": ["淨值組成", "淨值走勢"],
    },
    "kgi": {
        "name": "凱基投信",
        "targets": [
            ("00915", "凱基優選高股息30", "https://www.kgifund.com.tw/Fund/Detail?fundID=J015"),
        ],
        "click_texts": ["淨值組成", "基金淨值"],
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


def extract_comp_from_text(text: str) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    """
    從渲染後的網頁文字中解析：
      (A) 基本面額 / (B) 收益平準金 / (C) 資本損益平準金 / 基金淨值 / 日期
    """
    if not text:
        return None
    clean = re.sub(r"\s+", " ", text)

    def find_num(patterns: List[str]) -> Optional[float]:
        for pat in patterns:
            m = re.search(pat, clean)
            if m:
                v = parse_float(m.group(1))
                if v is not None and -500.0 <= v <= 5000.0:
                    return v
        return None

    face = find_num([
        r"(?:\(A\)\s*)?(?:基本面額|發行面額|面額)(?:\([^)]*\)|（[^）]*）)?[^0-9\-]{0,20}(\d+(?:\.\d+)?)",
    ])
    inc_b = find_num([
        r"(?:\+?\(B\)\s*)?收益平準金(?:\([^)]*\)|（[^）]*）)?[^0-9\-]{0,25}(-?\d+(?:\.\d+)?)",
    ])
    cap_c = find_num([
        r"(?:\+?\(C\)\s*)?資本(?:損益)?平準金(?:\([^)]*\)|（[^）]*）)?[^0-9\-]{0,25}(-?\d+(?:\.\d+)?)",
    ])
    nav = find_num([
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


def scrape_target_with_playwright(
    page: Any,
    code: str,
    name: str,
    url: str,
    click_texts: List[str],
    click_selectors: List[str],
    wait_text: str = "",
) -> Optional[Dict[str, Any]]:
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
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=28000)
        try:
            page.wait_for_load_state("networkidle", timeout=10000)
        except Exception:
            pass

        if wait_text:
            try:
                page.wait_for_selector(f"text={wait_text}", timeout=6000)
            except Exception:
                pass
        page.wait_for_timeout(1500)

        # 優先使用明確指定的互動選擇器（例如富邦 tbody a:has-text('淨值組成')）
        for sel in click_selectors:
            try:
                loc = page.locator(sel).first
                if loc.is_visible(timeout=2000):
                    loc.click(timeout=2500)
                    page.wait_for_timeout(1500)
                    break
            except Exception:
                continue

        # 其次嘗試點擊互動元件（button / a / tab），避開 <th> 表頭
        for kw in click_texts:
            for tag_sel in (
                f"button:has-text('{kw}')",
                f"a:has-text('{kw}')",
                f"[role='tab']:has-text('{kw}')",
                f"text={kw}",
            ):
                try:
                    loc = page.locator(tag_sel).first
                    if loc.is_visible(timeout=1200):
                        loc.click(timeout=2000)
                        page.wait_for_timeout(1200)
                        break
                except Exception:
                    continue

        parsed = intercepted[0] if intercepted else None
        if not parsed:
            body_text = page.inner_text("body")
            parsed = extract_comp_from_text(body_text)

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
    finally:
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
        "stage": "Stage 1 (9 大投信 · Playwright v2.1)",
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
    parser = argparse.ArgumentParser(description="FlowSystem Stage 1 v2.1: 9 大投信 ETF 淨值組成 Playwright 爬蟲")
    parser.add_argument("--providers", default="ALL", help="指定投信代碼（逗號分隔）或 ALL")
    parser.add_argument("--output", default="etf_nav_comp_db.json", help="輸出 JSON 檔案路徑")
    parser.add_argument("--manual-set", action="append", default=[], help="手動補登單筆：CODE,B,C[,FACE[,NAV[,DATE]]]")
    args = parser.parse_args()

    today = tw_today_str()
    db = load_existing_db(args.output)
    db["version"] = "1.1"
    db["stage"] = "Stage 1 (9 大投信 · Playwright v2.1)"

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
            browser = p.chromium.launch(
                headless=True,
                args=["--disable-blink-features=AutomationControlled", "--no-sandbox"],
            )
            context = browser.new_context(
                user_agent=(
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
                ),
                locale="zh-TW",
                viewport={"width": 1366, "height": 900},
                ignore_https_errors=True,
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
                prev_p = db["providers"].get(pid, {})
                print(f"-> 正在以 Chromium 抓取 [{pname}] ({pid}) ...")
                fetched_for_provider: List[Dict[str, Any]] = []
                last_err_msg = ""

                for code, name, url in meta["targets"]:
                    try:
                        row = scrape_target_with_playwright(
                            page, code, name, url, click_texts, click_selectors, wait_text
                        )
                        if row:
                            row["provider"] = pid
                            row["providerName"] = pname
                            row["source"] = f"{pid}_playwright"
                            merge_item(db, row)
                            fetched_for_provider.append(row)
                            print(f"   [HIT] {code} {name} => B={row['incomeBuf']}, C={row['capBuf']} ({row['date']})")
                        else:
                            print(f"   [MISS] {code} {name} 未擷取到 B/C 欄位")
                    except Exception as exc:
                        last_err_msg = str(exc)[:100]
                        print(f"   [ERR] {code} {name} 抓取異常：{last_err_msg}")
                    time.sleep(0.4)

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