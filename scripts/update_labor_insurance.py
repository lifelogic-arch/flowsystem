#!/usr/bin/env python3
"""
FlowSystem - 勞保老年給付法定費率與投保薪資分級表巡檢腳本 (labor_insurance_db.json)
比對勞動部勞工保險局投保薪資分級表頁面連結指紋與最新施行年度，異動時觸發 review_needed 提醒。
"""
import datetime
import hashlib
import json
import os
import re
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(ROOT, "labor_insurance_db.json")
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
    src = db.get("meta", {}).get("sources", {}).get("bliSalaryTable", "https://www.bli.gov.tw/0005475.html")
    prev_alert = db.get("changeAlerts", {}).get("bliSalaryTable", {})
    prev_fp = prev_alert.get("fingerprint", "")

    try:
        html = fetch_text(src)
        file_links = sorted(set(re.findall(r"/Files/\d+", html)))
        roc_years = sorted(set(int(m) for m in re.findall(r"(1[1-3]\d)\s*年\s*1\s*月\s*1\s*日起適用", html)))
        fp = hashlib.sha256(("|".join(file_links) + "|" + ",".join(map(str, roc_years))).encode("utf-8")).hexdigest()[:12]
        active_roc = int(db.get("meta", {}).get("activeRocYear", 116))
        max_roc = max(roc_years) if roc_years else active_roc

        if max_roc > active_roc:
            status = "review_needed"
            detail = f"偵測到勞保局新年度分級表（民國 {max_roc} 年起適用，高於現行 {active_roc} 年），請核對上下限與費率"
        elif prev_fp and prev_fp != fp:
            status = "review_needed"
            detail = f"勞保局分級表檔案連結指紋異動 ({prev_fp} -> {fp})，請確認是否有修正公告"
        else:
            status = "ok"
            detail = f"勞保局分級表指紋與現行 {active_roc} 年基準一致 ({fp}，偵測 {len(file_links)} 份附件)"

        db["changeAlerts"]["bliSalaryTable"] = {
            "status": status,
            "detectedAt": now_iso,
            "fingerprint": fp,
            "detail": detail,
        }
        db["meta"]["updatedAt"] = now_iso
    except Exception as e:
        db["changeAlerts"]["bliSalaryTable"] = {
            "status": prev_alert.get("status", "ok"),
            "detectedAt": now_iso,
            "fingerprint": prev_fp,
            "detail": f"勞保局網站暫時無法連線（{type(e).__name__}），保留既有 {db.get('meta', {}).get('activeRocYear', 116)} 年驗證基線",
        }
        db["meta"]["updatedAt"] = now_iso

    with open(DB_PATH, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)
    print("Updated labor_insurance_db.json:", db["changeAlerts"]["bliSalaryTable"]["status"])


if __name__ == "__main__":
    main()
