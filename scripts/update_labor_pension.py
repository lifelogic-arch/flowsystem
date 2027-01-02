#!/usr/bin/env python3
"""
FlowSystem - 新制勞工退休基金收益率與最低保證收益率自動更新腳本 (labor_pension_db.json)
每月 3 日 09:30 UTC+8 自動解析勞動基金運用局（blf.gov.tw）官方公告表格，
自動更新最新月份累計收益率、12 月全年確定收益率與兩年期定存最低保證收益率。
"""
import datetime
import json
import os
import re
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(ROOT, "labor_pension_db.json")
UA = "Mozilla/5.0 (compatible; FlowSystem-Bot/1.0; +https://lifelogic-arch.github.io/flowsystem/)"
TZ_TW = datetime.timezone(datetime.timedelta(hours=8))


def fetch_text(url, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def strip_tags(s):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s)).strip()


def parse_monthly_yields(html):
    rows = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S | re.I):
        tds = [strip_tags(td) for td in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr, flags=re.S | re.I)]
        if len(tds) < 2:
            continue
        m_ym = re.search(r"(\d{2,3})\s*年\s*(\d{1,2})\s*月", tds[0])
        m_pct = re.search(r"(-?\d+(?:\.\d+)?)\s*[%％]", tds[1])
        if m_ym and m_pct:
            roc_y = int(m_ym.group(1))
            mo = int(m_ym.group(2))
            pct = float(m_pct.group(1))
            ann = tds[2] if len(tds) >= 3 else ""
            rows.append((roc_y + 1911, roc_y, mo, pct, ann))
    return rows


def parse_guaranteed_yields(html):
    rows = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S | re.I):
        tds = [strip_tags(td) for td in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr, flags=re.S | re.I)]
        if len(tds) < 2:
            continue
        m_ym = re.search(r"(\d{2,3})\s*年\s*(\d{1,2})\s*月", tds[0])
        m_pct = re.search(r"(\d+(?:\.\d+)?)\s*[%％]", tds[1])
        if m_ym and m_pct:
            roc_y = int(m_ym.group(1))
            mo = int(m_ym.group(2))
            rows.append((roc_y + 1911, roc_y, mo, float(m_pct.group(1))))
    return rows


def main():
    with open(DB_PATH, "r", encoding="utf-8") as f:
        db = json.load(f)

    now_iso = datetime.datetime.now(TZ_TW).isoformat(timespec="seconds")
    sources = db.get("meta", {}).get("sources", {})
    notes = []
    status = "ok"

    try:
        m_html = fetch_text(sources.get("monthlyYield", ""))
        m_rows = parse_monthly_yields(m_html)
        if m_rows:
            m_rows.sort(key=lambda x: (x[0], x[2]), reverse=True)
            ad_y, roc_y, mo, pct, ann_str = m_rows[0]
            db["current"]["latestMonthlyYield"] = {
                "rocYearMonth": f"{roc_y}年{mo}月",
                "yearMonth": f"{ad_y}-{mo:02d}",
                "yieldPct": pct,
                "announcedDate": ann_str or now_iso[:10],
            }
            # 若有新的 12 月份全年確定收益率，自動寫入 annualConfirmedYields
            for y_ad, y_roc, m_num, y_pct, _ in m_rows:
                if m_num == 12 and y_ad >= 2014:
                    db["annualConfirmedYields"][str(y_ad)] = y_pct
            notes.append(f"最新累計收益率 {roc_y}年{mo}月 {pct:.4f}%")
        else:
            status = "review_needed"
            notes.append("收益率頁未解析到表格列（可能官網改版），保留既有數值")
    except Exception as e:
        notes.append(f"收益率頁連線略過({type(e).__name__})")

    try:
        g_html = fetch_text(sources.get("guaranteedYield", ""))
        g_rows = parse_guaranteed_yields(g_html)
        if g_rows:
            g_rows.sort(key=lambda x: (x[0], x[2]), reverse=True)
            ad_y, roc_y, mo, rate = g_rows[0]
            db["current"]["latestGuaranteedYield"] = {
                "rocYearMonth": f"{roc_y}年{mo}月",
                "yearMonth": f"{ad_y}-{mo:02d}",
                "ratePct": rate,
                "annualAvg115Pct": db["current"].get("latestGuaranteedYield", {}).get("annualAvg115Pct", rate),
            }
            notes.append(f"最低保證收益率 {roc_y}年{mo}月 {rate:.4f}%")
    except Exception as e:
        notes.append(f"保證收益率頁連線略過({type(e).__name__})")

    db["meta"]["updatedAt"] = now_iso
    db["changeAlerts"]["blfMonthlyYield"] = {
        "status": status,
        "detectedAt": now_iso,
        "detail": "；".join(notes) if notes else "維持既有官方基準",
    }

    with open(DB_PATH, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)
    print("Updated labor_pension_db.json:", db["changeAlerts"]["blfMonthlyYield"]["detail"])


if __name__ == "__main__":
    main()
