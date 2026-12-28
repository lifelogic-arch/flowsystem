@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================
echo   FlowSystem 歷史平準金一鍵匯入工具
echo ========================================================
echo.

if not exist "scripts\import_nav_comp_history.py" (
    echo [錯誤] 找不到 scripts\import_nav_comp_history.py
    echo 請確認 import_nav_comp_history.py 已放在 scripts 資料夾內。
    echo.
    pause
    exit /b 1
)

if not exist "downloads" (
    mkdir "downloads"
    echo 已自動建立 downloads 資料夾！
    echo 請把各投信下載的 CSV / XLSX 檔（檔名含代號如 00878.xlsx）放進 downloads 後，再重新雙擊本檔案。
    echo.
    start "" "downloads"
    pause
    exit /b 0
)

echo 正在掃描 downloads 資料夾並寫入 etf_nav_comp_db.json ...
echo.
python -X utf8 scripts\import_nav_comp_history.py --dir .\downloads --db etf_nav_comp_db.json

echo.
echo ========================================================
echo   執行完成！若看到 [HIT] 與寫入成功，
echo   接著只需把 etf_nav_comp_db.json 上傳回 GitHub 即可。
echo ========================================================
pause
