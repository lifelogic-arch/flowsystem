#!/usr/bin/env python3
"""
FlowSystem - 綜所稅法定參數庫自動巡檢腳本 (tax_rules_db.json)
比對財政部賦稅署綜所稅公告頁面指紋與最新年度關鍵字，有新年度公告或改版時標記 review_needed，
網路異常時安全保留既有驗證基線。
"""
import datetime
import hashlib
import json
import os
import re
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(ROOT, "tax_rules_db.json")
UA = "Mozilla/5.0 (compatible; FlowSystem-Bot/1.0; +https://lifelogic-arch.github.io/flowsystem/)"
TZ_TW = datetime.timezone(datetime.timedelta(hours=8))


def fetch_text(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def main():
    with open(DB_PATH, "r", encoding="utf-8") as f:
        db = json.load(f)

    now_iso = datetime.datetime.now(TZ_TW).isoformat(timespec="seconds")
    src = db.get("meta", {}).get("sources", {}).get("mofAnnouncement116", "https://www.dot.gov.tw/")
    prev_alert = db.get("changeAlerts", {}).get("mofTaxAnnouncement", {})
    prev_fp = prev_alert.get("fingerprint", "")

    try:
        html = fetch_text(src)
        text = re.sub(r"<[^>]+>", " ", html)
        text = re.sub(r"\s+", " ", text).strip()
        roc_matches = sorted(set(int(m) for m in re.findall(r"(1[1-3]\d)\s*年度綜合所得稅", text)))
        fp = hashlib.sha256((",".join(map(str, roc_matches)) + "|" + text[:1200]).encode("utf-8")).hexdigest()[:12]
        active_roc = int(db.get("meta", {}).get("activeRocYear", 116))
        max_roc = max(roc_matches) if roc_matches else active_roc

        if max_roc > active_roc:
            status = "review_needed"
            detail = f"偵測到新年度綜所稅公告（民國 {max_roc} 年度，高於現行 {active_roc} 年度），請核對並追加新年度參數"
        elif prev_fp and prev_fp != fp:
            status = "review_needed"
            detail = f"財政部公告頁面指紋異動 ({prev_fp} -> {fp})，請確認是否有修法或補充公告"
        else:
            status = "ok"
            detail = f"官網指紋與現行 {active_roc} 年度基準一致 ({fp})"

        db["changeAlerts"]["mofTaxAnnouncement"] = {
            "status": status,
            "detectedAt": now_iso,
            "fingerprint": fp,
            "detail": detail,
        }
        db["meta"]["updatedAt"] = now_iso
    except Exception as e:
        db["changeAlerts"]["mofTaxAnnouncement"] = {
            "status": prev_alert.get("status", "ok"),
            "detectedAt": now_iso,
            "fingerprint": prev_fp,
            "detail": f"官網暫時無法連線（{type(e).__name__}），保留既有 {db.get('meta', {}).get('activeRocYear', 116)} 年度驗證基線",
        }
        db["meta"]["updatedAt"] = now_iso

    with open(DB_PATH, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)
    print("Updated tax_rules_db.json:", db["changeAlerts"]["mofTaxAnnouncement"]["status"])


if __name__ == "__main__":
    main()
