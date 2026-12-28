#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FlowSystem 一次性歷史平準金匯入工具 v1.0
用途：將各投信官網下載的歷史淨值組成檔（CSV / TSV / XLSX）自動萃取出每年 H1(06月) 與 FY(12月)
最後一個營業日的「基本面額 (A) / 收益平準金 (B) / 資本損益平準金 (C) / 淨值」，
無痛合併寫入倉庫根目錄的 etf_nav_comp_db.json（供 SYS_08 歷史期末自動對接）。

零外部套件也能跑（內建純 Python XLSX 解析備援；若已裝 openpyxl 亦自動支援）。

使用範例：
  1. 批次匯入資料夾內所有檔案（推薦，檔名含代號如 00878.xlsx 即可自動辨識）：
     python scripts/import_nav_comp_history.py --dir ./downloads

  2. 指定單檔與代號：
     python scripts/import_nav_comp_history.py --code 00878 國泰00878近五年.xlsx

  3. 先預覽不寫檔：
     python scripts/import_nav_comp_history.py --dir ./downloads --dry-run

  4. 若想連其他月份（非 06/12 月）也一起保留：
     python scripts/import_nav_comp_history.py --dir ./downloads --all-months
"""

import argparse
import csv
import datetime
import io
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from typing import Any, Dict, List, Optional, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TW_TZ = datetime.timezone(datetime.timedelta(hours=8))

KNOWN_PROVIDERS: Dict[str, Tuple[str, str]] = {
    "0056": ("yuanta", "元大投信"),
    "00713": ("yuanta", "元大投信"),
    "00850": ("yuanta", "元大投信"),
    "00940": ("yuanta", "元大投信"),
    "00679B": ("yuanta", "元大投信"),
    "0050": ("yuanta", "元大投信"),
    "00878": ("cathay", "國泰投信"),
    "00881": ("cathay", "國泰投信"),
    "00922": ("cathay", "國泰投信"),
    "00687B": ("cathay", "國泰投信"),
    "00933B": ("cathay", "國泰投信"),
    "00725B": ("cathay", "國泰投信"),
    "00919": ("capital", "群益投信"),
    "00923": ("capital", "群益投信"),
    "00946": ("capital", "群益投信"),
    "00937B": ("capital", "群益投信"),
    "00929": ("fhtrust", "復華投信"),
    "00712": ("fhtrust", "復華投信"),
    "00758B": ("fhtrust", "復華投信"),
    "00900": ("fubon", "富邦投信"),
    "006208": ("fubon", "富邦投信"),
    "00692": ("fubon", "富邦投信"),
    "00740B": ("fubon", "富邦投信"),
    "00934": ("ctbc", "中國信託投信"),
    "00948B": ("ctbc", "中國信託投信"),
    "00915": ("kgi", "凱基投信"),
    "00945B": ("kgi", "凱基投信"),
    "00939": ("ezmoney", "統一投信"),
    "00918": ("uob", "大華銀投信"),
}


def tw_today_str() -> str:
    return datetime.datetime.now(TW_TZ).strftime("%Y-%m-%d")


def parse_date_iso(raw: Any) -> Optional[str]:
    """支援西元 YYYY/MM/DD、YYYY-MM-DD、YYYYMMDD 與民國年 114/06/30。"""
    s = str(raw or "").strip()
    if not s:
        return None
    # Excel 日期序列值處理（僅限 40000~60000）
    if re.fullmatch(r"\d{5}(?:\.0+)?", s):
        serial = int(float(s))
        if 40000 <= serial <= 60000:
            dt = datetime.date(1899, 12, 30) + datetime.timedelta(days=serial)
            return dt.strftime("%Y-%m-%d")
    s_clean = re.sub(r"\s+", "", s)
    m = re.search(r"(\d{4})[-/\.](\d{1,2})[-/\.](\d{1,2})", s_clean)
    if m:
        yr, mo, da = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 2010 <= yr <= 2035 and 1 <= mo <= 12 and 1 <= da <= 31:
            return f"{yr:04d}-{mo:02d}-{da:02d}"
    m = re.fullmatch(r"(\d{4})(\d{2})(\d{2})", s_clean)
    if m:
        yr, mo, da = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 2010 <= yr <= 2035 and 1 <= mo <= 12 and 1 <= da <= 31:
            return f"{yr:04d}-{mo:02d}-{da:02d}"
    m = re.search(r"(?<!\d)(\d{2,3})[-/\.](\d{1,2})[-/\.](\d{1,2})(?!\d)", s_clean)
    if m:
        roc, mo, da = int(m.group(1)), int(m.group(2)), int(m.group(3))
        yr = roc + 1911 if roc < 200 else roc
        if 2010 <= yr <= 2035 and 1 <= mo <= 12 and 1 <= da <= 31:
            return f"{yr:04d}-{mo:02d}-{da:02d}"
    return None


def parse_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).replace(",", "").strip()
    if not s or s in ("-", "--", "N/A", "n/a"):
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def detect_code(path: str, rows: List[List[str]], explicit_code: str = "") -> str:
    if explicit_code:
        return explicit_code.strip().upper()
    base = os.path.basename(path).upper()
    m = re.search(r"(?<!\d)(00\d{2,4}[A-Z]?)(?!\d)", base)
    if m:
        return m.group(1)
    head = " ".join(" ".join(r) for r in rows[:8]).upper()
    m = re.search(r"(?<!\d)(00\d{2,4}[A-Z]?)(?!\d)", head)
    if m:
        return m.group(1)
    return ""


def read_text_file_auto_enc(path: str) -> str:
    raw = open(path, "rb").read()
    for enc in ("utf-8-sig", "utf-8", "cp950", "big5"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="ignore")


def read_xlsx_pure_python(path: str) -> List[List[str]]:
    """純 Python 讀取 .xlsx 第一張工作表（無需安裝 openpyxl）。"""
    rows: List[List[str]] = []
    with zipfile.ZipFile(path, "r") as zf:
        shared: List[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
            for si in root.findall("s:si", ns):
                parts = [t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")]
                shared.append("".join(parts))

        sheet_files = sorted(
            n for n in zf.namelist()
            if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)
        )
        if not sheet_files:
            return rows
        sheet_xml = ET.fromstring(zf.read(sheet_files[0]))
        main_ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

        def col_idx(cell_ref: str) -> int:
            letters = re.match(r"([A-Z]+)", cell_ref or "")
            if not letters:
                return 0
            idx = 0
            for ch in letters.group(1):
                idx = idx * 26 + (ord(ch) - ord("A") + 1)
            return idx - 1

        for row_el in sheet_xml.iter(f"{main_ns}row"):
            cells: Dict[int, str] = {}
            max_c = -1
            for c_el in row_el.findall(f"{main_ns}c"):
                ref = c_el.attrib.get("r", "")
                ci = col_idx(ref) if ref else (max_c + 1)
                c_type = c_el.attrib.get("t", "")
                val = ""
                if c_type == "inlineStr":
                    val = "".join(t.text or "" for t in c_el.iter(f"{main_ns}t"))
                else:
                    v_el = c_el.find(f"{main_ns}v")
                    if v_el is not None and v_el.text is not None:
                        if c_type == "s":
                            si_i = int(v_el.text)
                            val = shared[si_i] if 0 <= si_i < len(shared) else ""
                        else:
                            val = v_el.text
                cells[ci] = str(val).strip()
                if ci > max_c:
                    max_c = ci
            if max_c >= 0:
                rows.append([cells.get(i, "") for i in range(max_c + 1)])
    return rows


def load_table_rows(path: str) -> List[List[str]]:
    ext = os.path.splitext(path)[1].lower()
    if ext == ".xlsx":
        try:
            import openpyxl  # type: ignore
            wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
            ws = wb.active
            out = [[("" if v is None else str(v).strip()) for v in row] for row in ws.iter_rows(values_only=True)]
            wb.close()
            return out
        except Exception:
            return read_xlsx_pure_python(path)
    text = read_text_file_auto_enc(path)
    delim = "\t" if ext == ".tsv" else ","
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    return [[c.strip() for c in row] for row in reader]


def extract_month_end_snapshots(rows: List[List[str]], all_months: bool = False) -> Dict[str, Dict[str, Any]]:
    """從表格列清單萃取每月最後一個營業日的 (face, b, c, nav, date)。"""
    # 找出含「收益平準金」或「資本...平準金」的表頭列
    hdr_idx = -1
    date_col = face_col = b_col = c_col = nav_col = -1
    for i, r in enumerate(rows[:25]):
        joined = " ".join(r)
        if ("收益平準金" in joined) or ("資本損益平準金" in joined) or ("資本平準金" in joined):
            d_i = f_i = b_i = c_i = n_i = -1
            for ci, cell in enumerate(r):
                h = re.sub(r"\s+", "", cell)
                if d_i < 0 and ("日期" in h):
                    d_i = ci
                if f_i < 0 and re.search(r"基本面額|基金面額|發行面額|面額|\(A\)", h):
                    f_i = ci
                if b_i < 0 and re.search(r"收益平準金|\(B\)", h) and ("B1" not in h) and ("B2" not in h):
                    b_i = ci
                if c_i < 0 and re.search(r"資本.*平準金|\(C\)", h):
                    c_i = ci
                if n_i < 0 and re.search(r"基金淨值|每單位淨值|淨值", h) and ("組成" not in h) and ("漲跌" not in h) and ("變化" not in h):
                    n_i = ci
            if b_i >= 0 or c_i >= 0:
                hdr_idx = i
                date_col, face_col, b_col, c_col, nav_col = d_i, f_i, b_i, c_i, n_i
                break

    if hdr_idx < 0:
        return {}

    # 若日期欄不在同一表頭列，檢查前 1 列或預設第 0 欄
    if date_col < 0 and hdr_idx > 0:
        for ci, cell in enumerate(rows[hdr_idx - 1]):
            if "日期" in cell:
                date_col = ci
                break
    if date_col < 0:
        date_col = 0

    by_ym: Dict[str, Dict[str, Any]] = {}
    for r in rows[hdr_idx + 1:]:
        if not r or date_col >= len(r):
            continue
        dt_iso = parse_date_iso(r[date_col])
        if not dt_iso:
            continue
        ym = dt_iso[:7]
        mo = ym[5:7]
        if not all_months and mo not in ("06", "12"):
            continue

        def get_num(ci: int) -> Optional[float]:
            if ci < 0 or ci >= len(r):
                return None
            return parse_float(r[ci])

        face = get_num(face_col)
        inc_b = get_num(b_col)
        cap_c = get_num(c_col)
        nav = get_num(nav_col)

        if inc_b is None and cap_c is None:
            continue
        if (inc_b is not None and abs(inc_b) > 200) or (cap_c is not None and abs(cap_c) > 500):
            continue

        prev = by_ym.get(ym)
        if not prev or dt_iso >= prev["date"]:
            by_ym[ym] = {
                "date": dt_iso,
                "nav": round(nav, 4) if nav is not None else None,
                "face": round(face, 4) if face is not None else None,
                "incomeBuf": round(inc_b, 4) if inc_b is not None else None,
                "capBuf": round(cap_c, 4) if cap_c is not None else None,
                "source": "official_export_import",
            }
    return by_ym


def load_db(path: str) -> Dict[str, Any]:
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("items"), dict):
            data.setdefault("providers", {})
            return data
    return {
        "version": "1.1",
        "stage": "Stage 1 (9 大投信 + 官方匯出歷史回填)",
        "updatedAt": tw_today_str(),
        "providers": {},
        "items": {},
    }


def merge_snapshots(db: Dict[str, Any], code: str, snapshots: Dict[str, Dict[str, Any]]) -> int:
    pid, pname = KNOWN_PROVIDERS.get(code, ("manual", "官方匯出匯入"))
    if code not in db["items"]:
        latest_ym = max(snapshots.keys())
        latest = snapshots[latest_ym]
        db["items"][code] = {
            "code": code,
            "name": "",
            "provider": pid,
            "providerName": pname,
            "date": latest["date"],
            "nav": latest["nav"],
            "face": latest["face"],
            "incomeBuf": latest["incomeBuf"],
            "capBuf": latest["capBuf"],
            "source": "official_export_import",
            "history": {},
        }
    item = db["items"][code]
    history = item.setdefault("history", {})
    added = 0
    for ym, snap in sorted(snapshots.items()):
        prev = history.get(ym)
        if prev and prev.get("date", "") >= snap["date"] and (prev.get("incomeBuf") is not None or prev.get("capBuf") is not None):
            continue
        history[ym] = snap
        added += 1
        # 只有當匯入資料日期比頂部現況更新時才順便更新頂部現況
        if snap["date"] > str(item.get("date") or ""):
            item["date"] = snap["date"]
            if snap["nav"] is not None:
                item["nav"] = snap["nav"]
            if snap["face"] is not None:
                item["face"] = snap["face"]
            if snap["incomeBuf"] is not None:
                item["incomeBuf"] = snap["incomeBuf"]
            if snap["capBuf"] is not None:
                item["capBuf"] = snap["capBuf"]
    return added


def collect_input_files(paths: List[str], dir_path: str) -> List[str]:
    files: List[str] = []
    if dir_path:
        if not os.path.isdir(dir_path):
            raise FileNotFoundError(f"找不到資料夾：{dir_path}")
        for fn in sorted(os.listdir(dir_path)):
            if os.path.splitext(fn)[1].lower() in (".csv", ".tsv", ".xlsx"):
                files.append(os.path.join(dir_path, fn))
    for p in paths:
        if os.path.isfile(p):
            files.append(p)
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description="將各投信官網下載的 CSV/TSV/XLSX 歷史淨值組成回填至 etf_nav_comp_db.json")
    parser.add_argument("files", nargs="*", help="單一或多個 CSV/TSV/XLSX 檔案路徑")
    parser.add_argument("--dir", default="", help="批次掃描資料夾內所有 CSV/TSV/XLSX")
    parser.add_argument("--code", default="", help="手動指定 ETF 代號（僅單檔使用）")
    parser.add_argument("--db", default="etf_nav_comp_db.json", help="目標 JSON 路徑（預設 etf_nav_comp_db.json）")
    parser.add_argument("--all-months", action="store_true", help="保留所有月份（預設僅取 H1=06月 / FY=12月 最後營業日）")
    parser.add_argument("--dry-run", action="store_true", help="只預覽萃取結果，不寫入 JSON")
    args = parser.parse_args()

    files = collect_input_files(args.files, args.dir)
    if not files:
        print("找不到可匯入的檔案（支援 .csv / .tsv / .xlsx）。請使用 --dir <資料夾> 或直接傳入檔名。")
        return 1

    db = load_db(args.db)
    total_added = 0

    for fp in files:
        rows = load_table_rows(fp)
        code = detect_code(fp, rows, args.code if len(files) == 1 else "")
        if not code:
            print(f"[SKIP] {os.path.basename(fp)}：無法自動辨識 ETF 代號（請在檔名加上如 00878，或用 --code 指定）")
            continue
        snaps = extract_month_end_snapshots(rows, all_months=args.all_months)
        if not snaps:
            print(f"[MISS] {os.path.basename(fp)} ({code})：未找到含「收益平準金／資本平準金」的歷史表頭")
            continue

        print(f"[HIT] {os.path.basename(fp)} ({code}) => 萃取出 {len(snaps)} 期：")
        for ym in sorted(snaps.keys()):
            s = snaps[ym]
            print(f"      {ym} ({s['date']}) | A={s['face']} | B={s['incomeBuf']} | C={s['capBuf']} | NAV={s['nav']}")
        if not args.dry_run:
            total_added += merge_snapshots(db, code, snaps)

    if args.dry_run:
        print("=== DRY-RUN 完成（未寫入檔案）===")
        return 0

    db["updatedAt"] = tw_today_str()
    with open(args.db, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)
    print(f"=== 完成：已將 {total_added} 期新歷史期末快照寫入 {args.db}（目前共收錄 {len(db['items'])} 檔）===")
    return 0


if __name__ == "__main__":
    sys.exit(main())