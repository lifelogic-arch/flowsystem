#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FlowSystem 照妖鏡診斷版 (v3.3-DIAG) — 僅跑 8 家重點投信各 1 檔（約 1～2 分鐘）
用途：印出各家真實 JSON API、按鈕文字、表格前幾列與「收益平準金/資本平準金」前後文字，
      讓後續一次精準寫死解析規則，不再盲猜。
備註：本診斷版不會改動現有的 etf_nav_comp_db.json。
"""

import argparse
import json
import re
import sys
import time
from typing import Any, Dict, List, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

DIAG_TARGETS: List[Tuple[str, str, str, str, List[str]]] = [
    ("cathay", "國泰 00878", "00878", "https://www.cathaysite.com.tw/ETF/detail/ECN?tab=etf2", ["查看", "淨值組成"]),
    ("capital", "群益 00919", "00919", "https://www.capitalfund.com.tw/etf/product/detail/00919/nav", ["淨值組成", "基金淨值組成"]),
    ("kgi", "凱基 00915", "00915", "https://www.kgifund.com.tw/Fund/Detail?fundID=J015", ["淨值組成"]),
    ("nomura", "野村 00935", "00935", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00935", ["淨值組成"]),
    ("sinopac", "永豐 00907", "00907", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=88&tab_on=2", ["淨值組成"]),
    ("ctbc", "中信 00934", "00934", "https://www.ctbcinvestments.com.tw/Etf/93150242", ["基金淨值", "淨值組成"]),
    ("fubon", "富邦 00900", "00900", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00900", ["淨值組成"]),
    ("ezmoney", "統一 00939", "00939", "https://www.ezmoney.com.tw/ETF/Fund/Info?fundCode=46YTW", ["淨值走勢", "淨值組成"]),
]


def inspect_page(page: Any, label: str) -> None:
    try:
        info = page.evaluate(r"""() => {
          const out = { title: document.title || '', buttons: [], tables: [], snippets: [] };
          const kwRe = /(淨值|組成|平準|查看|明細|走勢|歷史)/;
          const seen = new Set();
          for (const el of document.querySelectorAll('a, button, [role="tab"], li, span, td')) {
            const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
            if (!t || t.length > 24 || !kwRe.test(t)) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            const key = el.tagName + ':' + t;
            if (seen.has(key)) continue;
            seen.add(key);
            const href = el.getAttribute('href') || '';
            const onclick = (el.getAttribute('onclick') || '').slice(0, 60);
            out.buttons.push({ tag: el.tagName, text: t, href: href.slice(0, 80), onclick });
            if (out.buttons.length >= 20) break;
          }
          for (const tbl of document.querySelectorAll('table')) {
            const txt = (tbl.innerText || '').replace(/\s+/g, ' ').trim();
            if (!/(平準金|基本面額|淨值組成|收益分配)/.test(txt)) continue;
            const rows = Array.from(tbl.querySelectorAll('tr')).slice(0, 5).map(tr =>
              Array.from(tr.querySelectorAll('th, td')).map(c => (c.innerText || '').replace(/\s+/g, ' ').trim())
            ).filter(r => r.length > 0);
            if (rows.length) out.tables.push(rows);
            if (out.tables.length >= 3) break;
          }
          const body = (document.body ? document.body.innerText : '').replace(/\s+/g, ' ');
          for (const kw of ['基本面額', '資本損益平準金', '資本平準金', '收益平準金']) {
            let idx = 0, hits = 0;
            while ((idx = body.indexOf(kw, idx)) !== -1 && hits < 3) {
              const seg = body.slice(Math.max(0, idx - 30), Math.min(body.length, idx + 150));
              if (!/投資人|警語|可能導致原始投資金額/.test(seg)) {
                out.snippets.push(`[${kw}] ${seg}`);
                hits++;
              }
              idx += kw.length;
            }
          }
          return out;
        }""")
        print(f"  [{label}] title={info['title']!r}")
        if info["buttons"]:
            btns = [f"{b['tag']}('{b['text']}'" + (f" href={b['href']}" if b['href'] else "") + (f" on={b['onclick']}" if b['onclick'] else "") + ")" for b in info["buttons"][:12]]
            print(f"  [{label}] clickable: " + " | ".join(btns))
        if info["tables"]:
            for ti, rows in enumerate(info["tables"]):
                print(f"  [{label}] table#{ti+1}:")
                for r in rows[:4]:
                    print(f"     {r[:8]}")
        if info["snippets"]:
            for s in info["snippets"][:6]:
                print(f"  [{label}] text: {s}")
    except Exception as exc:
        print(f"  [{label}] inspect err: {str(exc)[:100]}")


def main() -> int:
    parser = argparse.ArgumentParser(description="FlowSystem 照妖鏡診斷版 (v3.3-DIAG)")
    parser.add_argument("--providers", default="ALL")
    parser.add_argument("--output", default="etf_nav_comp_db.json")
    parser.add_argument("--stage", default="all")
    parser.add_argument("--manual-set", action="append", default=[])
    parser.add_argument("--backfill", action="store_true")
    parser.parse_args()

    from playwright.sync_api import sync_playwright

    print("=== 開始執行 8 家重點投信【照妖鏡診斷】===")
    with sync_playwright() as p:
        browser = None
        for ch in ("msedge", "chrome", None):
            try:
                kw: Dict[str, Any] = {"headless": True, "args": ["--disable-blink-features=AutomationControlled"]}
                if ch:
                    kw["channel"] = ch
                browser = p.chromium.launch(**kw)
                print(f"[INFO] 瀏覽器引擎：{ch or 'chromium'}")
                break
            except Exception:
                continue

        tmp_ctx = browser.new_context(ignore_https_errors=True)
        tp = tmp_ctx.new_page()
        ua = tp.evaluate("() => navigator.userAgent").replace("HeadlessChrome", "Chrome")
        tmp_ctx.close()

        context = browser.new_context(
            user_agent=ua,
            locale="zh-TW",
            timezone_id="Asia/Taipei",
            viewport={"width": 1366, "height": 900},
            ignore_https_errors=True,
        )
        context.add_init_script("Object.defineProperty(navigator, 'webdriver', { get: () => undefined });")
        page = context.new_page()

        for pid, label, code, url, clicks in DIAG_TARGETS:
            print(f"\n================ [{pid}] {label} ================")
            apis: List[str] = []

            def on_resp(resp: Any) -> None:
                try:
                    ct = (resp.headers or {}).get("content-type", "").lower()
                    u = resp.url or ""
                    if resp.status == 200 and ("json" in ct or any(k in u.lower() for k in ("nav", "comp", "etf", "fund", "trend", "detail"))):
                        if "json" in ct:
                            body = resp.text()[:260].replace("\n", " ").replace("\r", " ")
                            apis.append(f"{u} => {body}")
                except Exception:
                    pass

            page.on("response", on_resp)
            extra_pages: List[Any] = []
            try:
                page.goto(url, wait_until="domcontentloaded", timeout=35000)
                try:
                    page.wait_for_load_state("networkidle", timeout=9000)
                except Exception:
                    pass
                page.wait_for_timeout(1800)
                inspect_page(page, "BEFORE")

                before_n = len(context.pages)
                for kw in clicks:
                    clicked = False
                    for sel in (
                        f"tbody a:has-text('{kw}')",
                        f"tbody button:has-text('{kw}')",
                        f"td a:has-text('{kw}')",
                        f"button:has-text('{kw}')",
                        f"a:has-text('{kw}')",
                        f"[role='tab']:has-text('{kw}')",
                        f"li:has-text('{kw}')",
                    ):
                        try:
                            loc = page.locator(sel).first
                            if loc.is_visible(timeout=1500):
                                loc.click(timeout=2500)
                                print(f"  [CLICKED] {sel}")
                                page.wait_for_timeout(2200)
                                clicked = True
                                break
                        except Exception:
                            continue
                    if not clicked:
                        print(f"  [NO-CLICK] 未找到可見按鈕: {kw}")

                if len(context.pages) > before_n:
                    extra_pages = context.pages[before_n:]
                    for i, ep in enumerate(extra_pages):
                        try:
                            ep.wait_for_load_state("domcontentloaded", timeout=6000)
                            ep.wait_for_timeout(1200)
                            inspect_page(ep, f"POPUP#{i+1}")
                        except Exception as exc:
                            print(f"  [POPUP#{i+1}] err: {exc}")

                inspect_page(page, "AFTER")

                if apis:
                    print(f"  [JSON APIs] ({len(apis)} 筆，列前 6 筆):")
                    for a in apis[:6]:
                        print(f"     {a}")
                else:
                    print("  [JSON APIs] 無攔截到 JSON")
            except Exception as exc:
                print(f"  [ERR] {str(exc)[:140]}")
            finally:
                for ep in extra_pages:
                    try:
                        ep.close()
                    except Exception:
                        pass
                try:
                    page.remove_listener("response", on_resp)
                except Exception:
                    pass
            time.sleep(0.6)

        browser.close()

    print("\n=== 照妖鏡診斷完成（etf_nav_comp_db.json 維持原狀未異動）===")
    return 0


if __name__ == "__main__":
    sys.exit(main())