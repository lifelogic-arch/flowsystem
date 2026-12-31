#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
smoke_test_all_modules.py — FlowSystem 全站 18 大模組＋核心 JSON＋SW 快取＋門禁頭像回歸 Playwright 自動巡檢腳本

檢查項目：
1. 驗證 8 份核心資料庫（7 份 ETF JSON ＋ utility_rates_db.json）皆存在、非空且為合法 JSON。
2. 核對 service-worker.js 內 CORE_ASSETS 預快取清單 100% 存在於專案目錄（0 遺漏／0 404）。
3. 自動於 localhost 隨機埠啟動本機靜態 HTTP 伺服器，使用 Playwright 無頭瀏覽器依序巡檢
   index.html 與 1.～18. 全部 19 個頁面：
   - 0 個未捕捉 JS 例外（pageerror）
   - 0 個本機資源 404 / 500（所有同源 HTML / JS / CSS / JSON / 圖片皆須 2xx/3xx）
   - 記錄 console.error（自動排除外部 CDN／字體／Google API／GitHub API 等預期外連提示）
   - 針對 INDEX 額外執行回歸驗證：全部模組顯示 (18) 且無殘留 (17)、密碼身分單次「驗證並進入」後外層門禁立即關閉且返回同步不重彈、大廳頭像正確渲染無空白破圖、站長體檢儀表板預設 100% 隱藏
   - 針對 SYS_07、SYS_08、SYS_18 額外檢查核心資料區已載入且無顯眼 NaN / undefined 渲染異常
4. 輸出清楚的逐頁 PASS/FAIL 總表，全部通過回傳結束代碼 0，否則回傳 1。

使用方式：
  python scripts/smoke_test_all_modules.py
  python scripts/smoke_test_all_modules.py --offline   # 封鎖外部 CDN 以測試離線穩定度
"""

from __future__ import annotations

import argparse
import datetime as dt
import functools
import http.server
import json
import os
import re
import socketserver
import sys
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TW_TZ = dt.timezone(dt.timedelta(hours=8))
ROOT_DIR = Path(__file__).resolve().parent.parent


def format_tw_datetime(d: dt.datetime) -> str:
    tw = d.astimezone(TW_TZ)
    period = "上午" if tw.hour < 12 else "下午"
    h12 = 12 if tw.hour in (0, 12) else (tw.hour % 12)
    return f"{tw.year}年{tw.month}月{tw.day}日 {period}{h12:02d}:{tw.minute:02d}"


def save_smoke_test_summary(root: Path, summary: Dict[str, Any]) -> None:
    health_path = root / "data_health_status.json"
    data: Dict[str, Any] = {}
    if health_path.exists():
        try:
            loaded = json.loads(health_path.read_text(encoding="utf-8-sig"))
            if isinstance(loaded, dict):
                data = loaded
        except Exception:
            data = {}
    if not data:
        data = {
            "version": "3.2",
            "checkedAt": summary["checkedAt"],
            "formattedCheckedAt": summary["checkedAtFormatted"],
            "overallStatus": "ok" if summary["status"] == "pass" else "warn",
            "summary": f"全站模組巡檢 {summary['passedPages']}/{summary['totalPages']}",
        }
    data["smokeTest"] = summary
    health_path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

CORE_JSON_DBS = [
    "etf_scale_db.json",
    "etf_holdings_db.json",
    "etf_nav_history.json",
    "etf_div_composition_db.json",
    "etf_div_calendar.json",
    "etf_nav_comp_db.json",
    "etf_financial_reservoir_db.json",
    "utility_rates_db.json",
]

# 外部離線／第三方服務預期訊息（不視為本機程式錯誤）
EXTERNAL_CONSOLE_IGNORE_PATTERNS = [
    re.compile(r"fonts\.googleapis\.com|fonts\.gstatic\.com", re.I),
    re.compile(r"accounts\.google\.com|apis\.google\.com|googleapis\.com|gsi/client|gapi", re.I),
    re.compile(r"api\.github\.com|finmindtrade\.com|twse\.com\.tw|tpex\.org\.tw|yahoo\.com", re.I),
    re.compile(r"cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|cdn\.tailwindcss\.com|unpkg\.com", re.I),
    re.compile(r"net::ERR_(?:INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|CONNECTION_REFUSED|BLOCKED_BY_CLIENT|FAILED|ABORTED)", re.I),
    re.compile(r"Failed to load resource:.*(?:403|429|ERR_)", re.I),
]

BAD_RENDER_RE = re.compile(r"(?:^|[\s$¥€£:：(（])(?:NaN|undefined)(?:[\s%元股張筆期檔)）,，。；;]|$)")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass


class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def start_static_server(directory: Path) -> Tuple[ThreadedHTTPServer, int, threading.Thread]:
    handler = functools.partial(QuietHandler, directory=str(directory))
    server = ThreadedHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port, thread


def check_core_jsons(root: Path) -> Tuple[bool, List[str]]:
    print("=== [1/3] 核心 ETF JSON 資料庫完整性驗證 ===")
    all_ok = True
    issues: List[str] = []
    for name in CORE_JSON_DBS:
        path = root / name
        if not path.exists():
            all_ok = False
            msg = f"[FAIL] {name}: 檔案不存在"
            print(" ", msg)
            issues.append(msg)
            continue
        size = path.stat().st_size
        if size < 200:
            all_ok = False
            msg = f"[FAIL] {name}: 檔案異常過小 ({size} bytes)"
            print(" ", msg)
            issues.append(msg)
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8-sig"))
            if not isinstance(data, dict) or not data:
                raise ValueError("根節點非有效非空物件")
            items = data.get("items") or data.get("catalog") or data.get("months") or data.get("electricity") or {}
            cnt = len(items) if hasattr(items, "__len__") else 0
            if cnt == 0:
                raise ValueError("主要資料節點為空")
            print(f"  [PASS] {name:<34} ({size:>9,} bytes | 項目數={cnt})")
        except Exception as exc:
            all_ok = False
            msg = f"[FAIL] {name}: JSON 解析／驗證失敗 ({exc})"
            print(" ", msg)
            issues.append(msg)
    return all_ok, issues


def check_service_worker_assets(root: Path) -> Tuple[bool, str, List[str]]:
    print("\n=== [2/3] service-worker.js 預快取清單核對 ===")
    sw_path = root / "service-worker.js"
    if not sw_path.exists():
        print("  [FAIL] service-worker.js 不存在")
        return False, "", ["service-worker.js 不存在"]

    txt = sw_path.read_text(encoding="utf-8")
    m_ver = re.search(r"CACHE_NAME\s*=\s*['\"]([^'\"]+)['\"]", txt)
    cache_ver = m_ver.group(1) if m_ver else "(未偵測到)"
    m_arr = re.search(r"CORE_ASSETS\s*=\s*\[(.*?)\];", txt, flags=re.S)
    if not m_arr:
        print("  [FAIL] 無法解析 CORE_ASSETS 陣列")
        return False, cache_ver, ["無法解析 CORE_ASSETS"]

    assets = re.findall(r"['\"]([^'\"]+)['\"]", m_arr.group(1))
    missing: List[str] = []
    for rel in assets:
        if rel in ("./", "/"):
            continue
        clean = rel[2:] if rel.startswith("./") else rel.lstrip("/")
        if not (root / clean).exists():
            missing.append(rel)

    if missing:
        print(f"  [FAIL] {cache_ver} | 發現 {len(missing)} 個不存在之預快取路徑: {missing}")
        return False, cache_ver, missing
    print(f"  [PASS] {cache_ver} | 全部 {len(assets)} 筆 CORE_ASSETS 路徑皆存在（0 漏檔／0 404）")
    return True, cache_ver, []


def discover_pages(root: Path) -> List[Tuple[str, str]]:
    """Return ordered list of (label, filename) for index.html + modules 1..17."""
    pages: List[Tuple[str, str]] = [("INDEX", "index.html")]
    numbered: List[Tuple[int, str]] = []
    for p in root.glob("*.html"):
        m = re.match(r"^(\d+)\.(.+)\.html$", p.name)
        if m:
            numbered.append((int(m.group(1)), p.name))
    numbered.sort(key=lambda x: x[0])
    for num, fname in numbered:
        pages.append((f"SYS_{num:02d}", fname))
    return pages


def is_ignored_console_error(text: str, location_url: str, local_origin: str) -> bool:
    if location_url and not location_url.startswith(local_origin) and location_url.startswith("http"):
        return True
    for pat in EXTERNAL_CONSOLE_IGNORE_PATTERNS:
        if pat.search(text):
            return True
    return False


def launch_browser(playwright_obj: Any) -> Tuple[Any, str]:
    """Launch bundled Chromium, falling back to system msedge / chrome on Windows."""
    last_err: Optional[Exception] = None
    for ch in (None, "msedge", "chrome"):
        try:
            if ch is None:
                return playwright_obj.chromium.launch(headless=True), "chromium"
            return playwright_obj.chromium.launch(headless=True, channel=ch), ch
        except Exception as exc:
            last_err = exc
    raise RuntimeError(f"無法啟動任何 Chromium/Edge/Chrome 瀏覽器: {last_err}")


def inspect_page(
    context: Any,
    base_url: str,
    label: str,
    filename: str,
    offline: bool = False,
) -> Dict[str, Any]:
    t0 = time.perf_counter()
    url = f"{base_url}/{urllib.parse.quote(filename)}"
    page = context.new_page()

    if offline:
        def _block_ext(route: Any) -> None:
            if route.request.url.startswith(base_url):
                route.continue_()
            else:
                route.abort()
        page.route("**/*", _block_ext)

    page_errors: List[str] = []
    local_http_errors: List[str] = []
    local_console_errors: List[str] = []
    ignored_console_errors: List[str] = []
    loaded_local_jsons: List[str] = []

    def on_pageerror(err: Any) -> None:
        page_errors.append(str(err).strip().splitlines()[0][:180])

    def on_console(msg: Any) -> None:
        if msg.type != "error":
            return
        txt = (msg.text or "").strip()
        loc = (msg.location or {}).get("url", "") if isinstance(msg.location, dict) else ""
        if is_ignored_console_error(txt, loc, base_url):
            ignored_console_errors.append(txt[:140])
        else:
            local_console_errors.append(f"{txt[:160]}" + (f" @ {loc}" if loc else ""))

    def on_response(resp: Any) -> None:
        ru = resp.url
        if not ru.startswith(base_url):
            return
        status = resp.status
        path_only = urllib.parse.unquote(urllib.parse.urlparse(ru).path)
        if status >= 400:
            local_http_errors.append(f"HTTP {status} {path_only}")
        elif path_only.endswith(".json") and status == 200:
            loaded_local_jsons.append(path_only.lstrip("/"))

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)
    page.on("response", on_response)

    nav_error = ""
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=25000)
        try:
            page.wait_for_load_state("networkidle", timeout=8000)
        except Exception:
            pass
        # Give async storage/JSON hydration extra breathing room on heavy modules
        extra_ms = 2200 if label in ("INDEX", "SYS_07", "SYS_08", "SYS_18") else 800
        page.wait_for_timeout(extra_ms)
    except Exception as exc:
        nav_error = str(exc)[:160]

    extra_notes: List[str] = []
    extra_failures: List[str] = []

    if not nav_error:
        try:
            body_info = page.evaluate("""() => {
                const txt = (document.body && document.body.innerText) ? document.body.innerText : '';
                return { title: document.title || '', textLen: txt.trim().length, sampleText: txt };
            }""")
            text_len = int(body_info.get("textLen") or 0)
            if text_len < 30:
                extra_failures.append(f"頁面渲染文字過少 (len={text_len})")

            if label == "INDEX":
                # 回歸檢查 1：全部模組數動態顯示 18，無殘留 (17) / 全部模組 (17)
                hub_counts = page.evaluate("""() => {
                    const filterAll = (document.getElementById('filterCountAll')?.textContent || '').trim();
                    const pillsTxt = (document.getElementById('moduleFilterPills')?.innerText || '').trim();
                    const cardCount = document.querySelectorAll('#mainCardsGrid .card').length;
                    const hasSys18Card = !!document.querySelector('#mainCardsGrid a[data-mod-id="sys18"]');
                    const edgeFirst = document.querySelector('#edgeDockModuleSelect option')?.textContent || '';
                    const edgeHasSys18 = !!document.querySelector('#edgeDockModuleSelect option[value*="|sys18"]');
                    const gmbFirst = document.querySelector('#gmbQuickLaunchSelect option')?.textContent || '';
                    const brandTag = (document.getElementById('cockpitBrandTag')?.textContent || '').trim();
                    const sysBadge = (document.querySelector('.sys-badge')?.textContent || '').trim();
                    const catalogLen = (typeof MODULES_CATALOG !== 'undefined' && Array.isArray(MODULES_CATALOG)) ? MODULES_CATALOG.length : -1;
                    const devHealthHidden = !document.getElementById('fdhmDashboardModal') && !document.getElementById('fdhmAuthModal');
                    return {
                        filterAll, pillsTxt, cardCount, hasSys18Card, edgeFirst, edgeHasSys18,
                        gmbFirst, brandTag, sysBadge, catalogLen, devHealthHidden
                    };
                }""")
                if hub_counts.get("filterAll") != "(18)" or "(17)" in str(hub_counts.get("pillsTxt", "")) or "全部模組 (17)" in str(hub_counts.get("pillsTxt", "")):
                    extra_failures.append(f"大廳全部模組計數異常: filterAll={hub_counts.get('filterAll')}, pills={hub_counts.get('pillsTxt')!r}")
                if hub_counts.get("catalogLen") != 18 or hub_counts.get("cardCount") != 18 or not hub_counts.get("hasSys18Card"):
                    extra_failures.append(f"大廳模組卡片數異常: catalog={hub_counts.get('catalogLen')}, cards={hub_counts.get('cardCount')}, hasSys18={hub_counts.get('hasSys18Card')}")
                if "18" not in str(hub_counts.get("edgeFirst", "")) or not hub_counts.get("edgeHasSys18") or "18" not in str(hub_counts.get("gmbFirst", "")):
                    extra_failures.append(f"快捷選單未更新至 18: edge={hub_counts.get('edgeFirst')!r}, hasSys18={hub_counts.get('edgeHasSys18')}, gmb={hub_counts.get('gmbFirst')!r}")
                if "18" not in str(hub_counts.get("brandTag", "")) or "18" not in str(hub_counts.get("sysBadge", "")):
                    extra_failures.append(f"頂部模組標章未更新至 18: brandTag={hub_counts.get('brandTag')!r}, sysBadge={hub_counts.get('sysBadge')!r}")
                if not hub_counts.get("devHealthHidden"):
                    extra_failures.append("站長體檢儀表板未保持預設隱藏")
                if any("data_health_status.json" in j for j in loaded_local_jsons):
                    extra_failures.append("一般訪客預設狀態誤請求 data_health_status.json")

                # 回歸檢查 2 & 3：完整模擬密碼身分單次「驗證並進入」關閉門禁 + 返回同步不重彈 + 大廳頭像正常渲染
                seed_ok = page.evaluate("""async () => {
                    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
                    const pwdHash = await sha256('SmokeGatePwd_9876');
                    const meta = {
                        currentProfileId: 'user_smoke_gate',
                        adminProfileId: 'user_smoke_gate',
                        profiles: [{
                            id: 'user_smoke_gate',
                            name: '回歸測試站長',
                            passwordHash: pwdHash,
                            avatarDataUrl: tinyPng,
                            avatarFrame: 'classic',
                            accentColor: '#3b5245',
                            createdAt: new Date().toISOString(),
                            updatedAt: new Date().toISOString(),
                            lastExportAt: new Date().toISOString(),
                            unsavedChangesCount: 0,
                            pinnedModules: []
                        }]
                    };
                    localStorage.setItem('LIFESTYLE_MULTI_PROFILES_META_V1', JSON.stringify(meta));
                    sessionStorage.clear();
                    if (window.AppStorage && typeof AppStorage.setItem === 'function') {
                        await AppStorage.setItem('LIFESTYLE_MULTI_PROFILES_META_V1', JSON.stringify(meta));
                    }
                    return true;
                }""")
                if seed_ok:
                    page.reload(wait_until="domcontentloaded", timeout=20000)
                    page.wait_for_timeout(1200)
                    # 確認啟動時已鎖定且開啟身分選擇門禁
                    page.wait_for_selector("#profileModalBackdrop.show .profile-item-left", timeout=5000)
                    page.click("#profileModalBackdrop .profile-item-left")
                    page.wait_for_selector("#verifyPasswordModal.show #verifyPasswordInput", timeout=5000)
                    page.fill("#verifyPasswordInput", "SmokeGatePwd_9876")
                    page.locator("#verifyPasswordModal button", has_text="驗證並進入").click(timeout=5000)
                    page.wait_for_timeout(900)

                    post_login = page.evaluate("""async () => {
                        const gate = document.getElementById('profileModalBackdrop');
                        const verify = document.getElementById('verifyPasswordModal');
                        const gateDisp = gate ? getComputedStyle(gate).display : 'missing';
                        const verifyDisp = verify ? getComputedStyle(verify).display : 'missing';
                        const avImg = document.querySelector('#profileAvatarCircle .avatar-inner-clip img');
                        const gmbImg = document.querySelector('#gmbAvatarCircle .avatar-inner-clip img');
                        const hoverOv = document.querySelector('#profileAvatarCircle .avatar-hover-overlay');
                        const unlocked1 = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : false;

                        // 模擬 Google Drive OAuth 彈窗返回觸發 syncOnReturnToHub，驗證不會重彈門禁
                        if (typeof syncOnReturnToHub === 'function') {
                            await syncOnReturnToHub(false);
                        }
                        const gateAfterSync = gate ? (gate.classList.contains('show') || getComputedStyle(gate).display !== 'none') : true;
                        const unlocked2 = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : false;
                        return {
                            unlocked1,
                            unlocked2,
                            gateHasShow: gate ? gate.classList.contains('show') : true,
                            gateDisp,
                            verifyHasShow: verify ? verify.classList.contains('show') : true,
                            verifyDisp,
                            gateAfterSync,
                            avImgOk: !!(avImg && avImg.src && avImg.src.startsWith('data:image/png') && avImg.complete && avImg.naturalWidth > 0),
                            gmbImgOk: !!(gmbImg && gmbImg.src && gmbImg.src.startsWith('data:image/png') && gmbImg.complete && gmbImg.naturalWidth > 0),
                            hasHoverOverlay: !!hoverOv
                        };
                    }""")
                    if not post_login.get("unlocked1") or post_login.get("gateHasShow") or post_login.get("gateDisp") != "none":
                        extra_failures.append(f"單次密碼驗證後外層門禁未關閉: {post_login}")
                    if post_login.get("verifyHasShow") or post_login.get("verifyDisp") != "none":
                        extra_failures.append(f"密碼驗證框未關閉: {post_login}")
                    if post_login.get("gateAfterSync") or not post_login.get("unlocked2"):
                        extra_failures.append(f"返回同步後誤重彈門禁: {post_login}")
                    if not post_login.get("avImgOk") or not post_login.get("gmbImgOk") or not post_login.get("hasHoverOverlay"):
                        extra_failures.append(f"大廳頭像渲染異常（空白或破圖）: {post_login}")
                    if not extra_failures:
                        extra_notes.append("18模組計數OK, 單次驗證關門禁+同步不重彈OK, 頭像渲染OK")

            # SYS_07 / SYS_08 / SYS_18 深度渲染防呆檢查
            if label in ("SYS_07", "SYS_08", "SYS_18"):
                visible_txt = str(body_info.get("sampleText") or "")
                bad_hits: List[str] = []
                for ln in visible_txt.splitlines():
                    ln_s = ln.strip()
                    if not ln_s:
                        continue
                    if BAD_RENDER_RE.search(ln_s):
                        bad_hits.append(ln_s[:80])
                if bad_hits:
                    extra_failures.append(f"畫面出現 NaN/undefined 異常 ({len(bad_hits)}處): {bad_hits[:2]}")

                if label == "SYS_07":
                    sys07_ok = page.evaluate("""() => {
                        return {
                            hasPortfolio: typeof AppPortfolio !== 'undefined',
                            hasRanking: typeof AppEtfRanking !== 'undefined',
                            hasScale: typeof AppHistoryScale !== 'undefined'
                        };
                    }""")
                    if not (sys07_ok.get("hasPortfolio") and sys07_ok.get("hasRanking")):
                        extra_failures.append(f"SYS_07 核心物件未就緒: {sys07_ok}")
                    else:
                        uniq_j = sorted(set(loaded_local_jsons))
                        extra_notes.append(f"核心物件就緒, JSON200={len(uniq_j)}份, 0 NaN/undef")

                if label == "SYS_08":
                    sys08_ok = page.evaluate("""() => {
                        return {
                            hasReservoir: typeof window.Sys08Reservoir !== 'undefined' || typeof window.SYS08_RESERVOIR !== 'undefined' || !!document.getElementById('etfListContainer') || !!document.querySelector('[id*=\"reservoir\"], [id*=\"etf\"]'),
                            divCalLoaded: !!(window._sys08ExtDivCalCache || window.__SYS08_DIV_CALENDAR),
                            scaleCatLoaded: !!(window.__SYS08_SCALE_CATALOG && Object.keys(window.__SYS08_SCALE_CATALOG).length > 0),
                            hasSys04Sync: !!window.Sys08Sys04Sync,
                            hasSyncPanel: !!document.getElementById('sys08Sys04SyncPanel'),
                            syncDefaultOff: !!(document.getElementById('s08SyncEnabledToggle') && !document.getElementById('s08SyncEnabledToggle').checked),
                            hasPrimaryLock: !!(document.getElementById('s08PrimaryLockBadge') && document.getElementById('s08PrimaryLockBadge').textContent.includes('既有持股／主組合'))
                        };
                    }""")
                    if not (sys08_ok.get("hasSys04Sync") and sys08_ok.get("hasSyncPanel") and sys08_ok.get("syncDefaultOff") and sys08_ok.get("hasPrimaryLock")):
                        extra_failures.append(f"SYS_08→SYS_04 v3.14 串接面板異常: {sys08_ok}")
                    else:
                        uniq_j = sorted(set(loaded_local_jsons))
                        extra_notes.append(f"資料區+SYS_04串接v3.14就緒, JSON200={len(uniq_j)}份, 0 NaN/undef")

                if label == "SYS_18":
                    sys18_ok = page.evaluate("""() => {
                        const diag = (window.AppUtility99 && typeof window.AppUtility99.getSummaryForDiagnostics === 'function')
                            ? window.AppUtility99.getSummaryForDiagnostics() : null;
                        return { hasCore: !!window.AppUtility99, ratesLoaded: !!(diag && diag.ratesLoaded) };
                    }""")
                    if not (sys18_ok.get("hasCore") and sys18_ok.get("ratesLoaded")):
                        extra_failures.append(f"SYS_18 核心或費率庫未就緒: {sys18_ok}")
                    else:
                        uniq_j = sorted(set(loaded_local_jsons))
                        extra_notes.append(f"AppUtility99就緒, JSON200={len(uniq_j)}份, 0 NaN/undef")

            if label == "SYS_09":
                sys09_ok = page.evaluate("""() => {
                    const sync = window.Sys09Sys04Sync;
                    const panel = document.getElementById('sys09Sys04SyncPanel');
                    const toggleA = document.getElementById('s09SyncEnabledToggle');
                    const advDrawer = document.getElementById('s09AdvancedDrawer');
                    const skipClosed = document.getElementById('s09SkipClosedChk');
                    const startDateInp = document.getElementById('s09SyncStartDateInput');
                    const horizonSel = document.getElementById('s09ForecastHorizonSelect');
                    const conflictSel = document.getElementById('s09ConflictPrefSelect');
                    const repaySum = document.getElementById('s09RepaySummaryText');
                    const badge = document.getElementById('s09RepayPlanCountBadge');
                    const panelText = panel ? (panel.innerText || '') : '';
                    const hasJargon = /\\bCat1[123]\\b/.test(panelText);
                    const hasSingleLabel = (document.body.innerText || '').includes('單筆實際還款');
                    const prevBizDate = sync && typeof sync.calcNextDateBySys09Rule === 'function'
                        ? sync.calcNextDateBySys09Rule('2026-07-07', { dayMode: 'inclusive', weekendRule: 'prev_biz' }) : '';
                    const phaseCheck = sync && typeof sync.getCyclePhaseInfo === 'function'
                        ? sync.getCyclePhaseInfo({ startRound: 1, startPhase: 2 }, 1).label : '';
                    const drawdownChk = document.querySelector('input[id^="chk-sync-drawdown-"]');
                    const cycleBar = document.querySelector('div[id^="s09-cycle-start-bar-"]');
                    return {
                        hasSync: !!sync,
                        hasPanel: !!panel,
                        defaultOff: !!(toggleA && !toggleA.checked),
                        advCollapsed: !!(advDrawer && getComputedStyle(advDrawer).display === 'none'),
                        noJargon: !hasJargon,
                        badgeZero: !!(badge && badge.textContent.trim() === '0 組'),
                        skipClosedDefaultOn: !!(skipClosed && skipClosed.checked),
                        startDateDefaultEmpty: !!(startDateInp && startDateInp.value === ''),
                        hasSelects: !!(horizonSel && conflictSel),
                        hasRepaySummary: !!repaySum,
                        hasSingleLabel,
                        prevBizDate,
                        phaseCheck,
                        drawdownDefaultOff: !!(drawdownChk && !drawdownChk.checked),
                        hasCycleBar: !!cycleBar
                    };
                }""")
                if not (sys09_ok.get("hasSync") and sys09_ok.get("hasPanel") and sys09_ok.get("defaultOff")
                        and sys09_ok.get("advCollapsed") and sys09_ok.get("noJargon")
                        and sys09_ok.get("badgeZero") and sys09_ok.get("skipClosedDefaultOn")
                        and sys09_ok.get("startDateDefaultEmpty") and sys09_ok.get("hasSelects")
                        and sys09_ok.get("hasRepaySummary") and sys09_ok.get("hasSingleLabel")
                        and sys09_ok.get("prevBizDate") == "2027-01-01"
                        and sys09_ok.get("phaseCheck") == "1-3期 換約"
                        and sys09_ok.get("drawdownDefaultOff") and sys09_ok.get("hasCycleBar")):
                    extra_failures.append(f"SYS_09→SYS_04 v3.13 串接面板或撥款選填／三期輪迴異常: {sys09_ok}")
                else:
                    extra_notes.append("SYS_04串接v3.13就緒(撥款預設關/醒目輪迴列/白話2卡/0組)")
        except Exception as exc:
            extra_failures.append(f"DOM 檢查異常: {str(exc)[:120]}")

    elapsed = time.perf_counter() - t0
    page.close()

    passed = (
        not nav_error
        and len(page_errors) == 0
        and len(local_http_errors) == 0
        and len(local_console_errors) == 0
        and len(extra_failures) == 0
    )

    return {
        "label": label,
        "filename": filename,
        "passed": passed,
        "elapsed": elapsed,
        "nav_error": nav_error,
        "page_errors": page_errors,
        "local_http_errors": local_http_errors,
        "local_console_errors": local_console_errors,
        "ignored_console_errors": ignored_console_errors,
        "extra_failures": extra_failures,
        "extra_notes": extra_notes,
        "loaded_jsons": sorted(set(loaded_local_jsons)),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="FlowSystem 全站 18 大模組 Playwright 自動巡檢")
    parser.add_argument("--offline", action="store_true", help="封鎖外部網路請求以測試純離線行為")
    args = parser.parse_args()

    json_ok, _ = check_core_jsons(ROOT_DIR)
    sw_ok, sw_ver, _ = check_service_worker_assets(ROOT_DIR)

    pages = discover_pages(ROOT_DIR)
    print(f"\n=== [3/3] Playwright 全站巡檢（index.html ＋ {len(pages) - 1} 大模組，共 {len(pages)} 頁）===")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("[ERROR] 未安裝 playwright，請先執行：python -m pip install playwright")
        return 1

    server, port, _thread = start_static_server(ROOT_DIR)
    base_url = f"http://127.0.0.1:{port}"
    print(f"[INFO] 本機靜態伺服器啟動：{base_url}")

    results: List[Dict[str, Any]] = []
    try:
        with sync_playwright() as p:
            browser, ch_name = launch_browser(p)
            print(f"[INFO] 使用瀏覽器核心：{ch_name} (headless)")
            context = browser.new_context(
                viewport={"width": 1440, "height": 900},
                locale="zh-TW",
                ignore_https_errors=True,
                service_workers="block",  # 巡檢直測最新靜態檔，避免舊 SW 快取干擾
            )
            for label, fname in pages:
                res = inspect_page(context, base_url, label, fname, offline=args.offline)
                results.append(res)
                st = "PASS" if res["passed"] else "FAIL"
                note_str = "; ".join(res["extra_notes"]) if res["extra_notes"] else ""
                print(
                    f"  [{st}] {label:<6} {fname:<34} | {res['elapsed']:>4.1f}s | "
                    f"404={len(res['local_http_errors'])} | err={len(res['page_errors'])} | "
                    f"cerr={len(res['local_console_errors'])}"
                    + (f" | {note_str}" if note_str else "")
                )
                if not res["passed"]:
                    for e in ([res["nav_error"]] if res["nav_error"] else []) + res["local_http_errors"] + res["page_errors"] + res["local_console_errors"] + res["extra_failures"]:
                        print(f"         -> {e}")
            browser.close()
    finally:
        server.shutdown()
        server.server_close()

    pass_pages = sum(1 for r in results if r["passed"])
    fail_pages = len(results) - pass_pages
    local_404_count = sum(len(r["local_http_errors"]) for r in results)
    page_err_count = sum(len(r["page_errors"]) for r in results)
    local_cerr_count = sum(len(r["local_console_errors"]) for r in results)
    all_passed = json_ok and sw_ok and (fail_pages == 0)

    now_tw = dt.datetime.now(TW_TZ)
    smoke_summary = {
        "checkedAt": now_tw.strftime("%Y-%m-%d %H:%M UTC+8"),
        "checkedAtFormatted": format_tw_datetime(now_tw),
        "passedPages": pass_pages,
        "totalPages": len(results),
        "local404Count": local_404_count,
        "pageErrorCount": page_err_count,
        "localConsoleErrorCount": local_cerr_count,
        "swVersion": sw_ver,
        "status": "pass" if all_passed else "fail",
    }
    try:
        save_smoke_test_summary(ROOT_DIR, smoke_summary)
        print(f"[INFO] 已寫入最新巡檢摘要至 data_health_status.json (smokeTest: {pass_pages}/{len(results)} {smoke_summary['status'].upper()})")
    except Exception as exc:
        print(f"[WARN] 寫入 smokeTest 至 data_health_status.json 失敗：{exc}")

    print("\n================================================================")
    print(f"  巡檢總結：JSON={'PASS' if json_ok else 'FAIL'} | SW({sw_ver})={'PASS' if sw_ok else 'FAIL'} | 頁面={pass_pages}/{len(results)} PASS")
    print("================================================================")
    return 0 if all_passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
