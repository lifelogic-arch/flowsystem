#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
將 14 筆投信正式「ETF 收益分配通知書」實際結算組成（0056 / 00878 / 00713）
安全增量整併至本機 etf_div_composition_db.json（不動到其餘 90+ 檔官方紀錄）。
"""
import json
from pathlib import Path
from datetime import date

NOTICE_RECORDS = {
  "0056": [
    {
      "exDate": "2025-04-23",
      "payDate": "2025-05-14",
      "amt": 1.07,
      "p54c": 3.93,
      "pEq": 49.15,
      "pCap": 46.92,
      "pOther": 0.0,
      "note": "通知書實際結算",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2025-07-21",
      "payDate": "2025-08-08",
      "amt": 0.866,
      "p54c": 12.93,
      "pEq": 50.12,
      "pCap": 36.95,
      "pOther": 0.0,
      "note": "通知書實際結算",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2025-10-23",
      "payDate": "2025-11-14",
      "amt": 0.866,
      "p54c": 44.92,
      "pEq": 0.92,
      "pCap": 54.16,
      "pOther": 0.0,
      "note": "通知書實際結算（含71海外營利）",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2026-04-23",
      "payDate": "2026-05-14",
      "amt": 1.0,
      "p54c": 27.0,
      "pEq": 0.0,
      "pCap": 73.0,
      "pOther": 0.0,
      "note": "通知書實際結算",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2026-07-21",
      "payDate": "2026-08-10",
      "amt": 1.35,
      "p54c": 34.96,
      "pEq": 0.0,
      "pCap": 65.04,
      "pOther": 0.0,
      "note": "通知書實際結算",
      "source": "official_notice_actual"
    }
  ],
  "00878": [
    {
      "exDate": "2025-02-20",
      "payDate": "2025-03-18",
      "amt": 0.5,
      "p54c": 60.92,
      "pEq": 19.09,
      "pCap": 19.99,
      "pOther": 0.0,
      "note": "通知書實際結算（含5A/5B/61D利息）",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2025-05-19",
      "payDate": "2025-06-13",
      "amt": 0.47,
      "p54c": 33.63,
      "pEq": 25.97,
      "pCap": 40.4,
      "pOther": 0.0,
      "note": "通知書實際結算（含5A/5B/61D利息）",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2025-08-18",
      "payDate": "2025-09-11",
      "amt": 0.4,
      "p54c": 56.05,
      "pEq": 1.62,
      "pCap": 42.33,
      "pOther": 0.0,
      "note": "通知書實際結算（含71海外股利）",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2025-11-18",
      "payDate": "2025-12-12",
      "amt": 0.4,
      "p54c": 46.88,
      "pEq": 1.22,
      "pCap": 51.9,
      "pOther": 0.0,
      "note": "通知書實際結算（含71海外股利）",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2026-05-19",
      "payDate": "2026-06-12",
      "amt": 0.66,
      "p54c": 33.94,
      "pEq": 0.76,
      "pCap": 65.3,
      "pOther": 0.0,
      "note": "通知書實際結算（含71海外股利）",
      "source": "official_notice_actual"
    }
  ],
  "00713": [
    {
      "exDate": "2025-06-20",
      "payDate": "2025-07-11",
      "amt": 1.1,
      "p54c": 33.0,
      "pEq": 42.0,
      "pCap": 25.0,
      "pOther": 0.0,
      "note": "通知書實際結算（含資本公積）",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2025-09-19",
      "payDate": "2025-10-15",
      "amt": 0.78,
      "p54c": 81.28,
      "pEq": 1.93,
      "pCap": 16.79,
      "pOther": 0.0,
      "note": "通知書實際結算（含資本公積）",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2025-12-19",
      "payDate": "2026-01-12",
      "amt": 0.78,
      "p54c": 97.05,
      "pEq": 2.95,
      "pCap": 0.0,
      "pOther": 0.0,
      "note": "通知書實際結算（含資本公積）",
      "source": "official_notice_actual"
    },
    {
      "exDate": "2026-03-20",
      "payDate": "2026-04-14",
      "amt": 0.78,
      "p54c": 20.0,
      "pEq": 0.0,
      "pCap": 80.0,
      "pOther": 0.0,
      "note": "通知書實際結算",
      "source": "official_notice_actual"
    }
  ]
}

def main():
    db_path = Path("etf_div_composition_db.json")
    if not db_path.exists():
        print("[ERROR] 找不到 etf_div_composition_db.json，請將本檔案放在 flowsystem 根目錄下執行。")
        return

    db = json.loads(db_path.read_text(encoding="utf-8-sig"))
    items = db.setdefault("items", {})

    updated = 0
    inserted = 0
    for code, recs in NOTICE_RECORDS.items():
        cur_list = items.get(code) or []
        by_ex = {r["exDate"]: r for r in cur_list if isinstance(r, dict) and r.get("exDate")}
        for r in recs:
            ex = r["exDate"]
            if ex in by_ex:
                updated += 1
            else:
                inserted += 1
            by_ex[ex] = r
        items[code] = sorted(by_ex.values(), key=lambda x: x["exDate"])

    db["updatedAt"] = str(date.today())
    db_path.write_text(json.dumps(db, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    total_recs = sum(len(v) for v in items.values())
    print(f"[OK] 已成功整併 14 筆通知書實際結算資料（覆寫升級 {updated} 筆、新增 {inserted} 筆）！")
    print(f"     目前 etf_div_composition_db.json 共 {len(items)} 檔 ETF、累計 {total_recs} 筆紀錄。")

if __name__ == "__main__":
    main()