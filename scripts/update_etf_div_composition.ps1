param(
    [int]$LookbackMonths = 14
)
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "  ETF 歷次配息組成自動抓取工具 (產出 etf_div_composition_db.json)" -ForegroundColor Cyan
Write-Host "  來源：集保結算所 FundClear ETF 觀測站（54C / 收益平準金 / 資本利得）" -ForegroundColor DarkCyan
Write-Host "==================================================================" -ForegroundColor Cyan

$scriptDir = (Get-Location).Path
$outDbPath = Join-Path $scriptDir "etf_div_composition_db.json"
$twNow = [System.DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).DateTime
$todayStr = $twNow.ToString("yyyy-MM-dd")
$startDateStr = $twNow.AddMonths(-$LookbackMonths).ToString("yyyy-MM-dd")

# 1. 載入既有 etf_div_composition_db.json（保護歷史基準不被空值覆寫）
$existingItems = @{}
if (Test-Path -LiteralPath $outDbPath) {
    try {
        $oldObj = Get-Content -LiteralPath $outDbPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($oldObj -and $oldObj.items) {
            foreach ($p in $oldObj.items.PSObject.Properties) {
                $codeKey = ([string]$p.Name).Trim().ToUpper()
                $rowMap = @{}
                foreach ($r in @($p.Value)) {
                    if ($r -and $r.exDate) {
                        $rowMap[[string]$r.exDate] = @{
                            exDate = [string]$r.exDate
                            amt    = [math]::Round([double]$r.amt, 4)
                            p54c   = [math]::Round([double]$r.p54c, 2)
                            pEq    = [math]::Round([double]$r.pEq, 2)
                            pCap   = [math]::Round([double]$r.pCap, 2)
                            pOther = if ($null -ne $r.pOther) { [math]::Round([double]$r.pOther, 2) } else { 0.0 }
                            note   = if ($r.note) { [string]$r.note } else { "" }
                        }
                    }
                }
                if ($rowMap.Count -gt 0) { $existingItems[$codeKey] = $rowMap }
            }
        }
        Write-Host "  [已載入既有資料] 共 $($existingItems.Count) 檔 ETF 配息組成基準" -ForegroundColor DarkCyan
    } catch {
        Write-Host "  [提示] 讀取既有 JSON 異常，將以全新結構建立：$($_.Exception.Message)" -ForegroundColor Yellow
    }
}

$headers = @{
    "User-Agent"      = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36"
    "Accept"          = "application/json, text/plain, */*"
    "Accept-Language" = "zh-TW,zh;q=0.9,en;q=0.8"
    "Referer"         = "https://www.fundclear.com.tw/etf"
}

function Parse-NumVal($v) {
    if ($null -eq $v) { return 0.0 }
    $s = ([string]$v -replace '[^0-9.-]', '').Trim()
    $d = 0.0
    if ($s -and [double]::TryParse($s, [ref]$d)) { return $d }
    return 0.0
}

function Normalize-IsoDate($raw) {
    $s = ([string]$raw).Trim()
    if ($s -match '^(\d{4})[-/](\d{1,2})[-/](\d{1,2})') {
        return ("{0:D4}-{1:D2}-{2:D2}" -f [int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
    }
    if ($s -match '^(\d{4})(\d{2})(\d{2})$') {
        return ("{0}-{1}-{2}" -f $Matches[1], $Matches[2], $Matches[3])
    }
    if ($s -match '^(\d{2,3})[-/](\d{1,2})[-/](\d{1,2})') {
        return ("{0:D4}-{1:D2}-{2:D2}" -f ([int]$Matches[1] + 1911), [int]$Matches[2], [int]$Matches[3])
    }
    return ""
}

# 2. 向集保結算所 FundClear ETF 觀測站查詢配息組成（支援多端點備援）
$fetchedRows = 0
$fundclearEndpoints = @(
    "https://www.fundclear.com.tw/api/etf/dividend?startDate=$startDateStr&endDate=$todayStr",
    "https://www.fundclear.com.tw/etf/api/dividend?startDate=$startDateStr&endDate=$todayStr"
)

foreach ($ep in $fundclearEndpoints) {
    if ($fetchedRows -gt 0) { break }
    try {
        Write-Host "  -> 嘗試連線集保 FundClear 配息組成端點：$ep" -ForegroundColor Gray
        $resp = Invoke-RestMethod -Uri $ep -Headers $headers -TimeoutSec 25 -Method Get
        $arr = $null
        if ($resp -is [System.Array]) { $arr = $resp }
        elseif ($resp.data -is [System.Array]) { $arr = $resp.data }
        elseif ($resp.result -is [System.Array]) { $arr = $resp.result }
        elseif ($resp.items -is [System.Array]) { $arr = $resp.items }

        if ($arr -and $arr.Count -gt 0) {
            foreach ($row in $arr) {
                $cd = ""
                foreach ($k in @("etfCode", "stockCode", "code", "secCode", "fundCode")) {
                    if ($row.PSObject.Properties[$k] -and $row.$k) { $cd = ([string]$row.$k).Trim().ToUpper(); break }
                }
                if ($cd -notmatch '^00[0-9]{2,4}[A-Z]{0,2}$') { continue }

                $exDt = ""
                foreach ($k in @("exDate", "exDivDate", "divDate", "tradeDate")) {
                    if ($row.PSObject.Properties[$k] -and $row.$k) { $exDt = Normalize-IsoDate $row.$k; if ($exDt) { break } }
                }
                if (-not $exDt) { continue }

                $amt = 0.0
                foreach ($k in @("divAmt", "dividend", "amount", "cashDiv", "distAmt")) {
                    if ($row.PSObject.Properties[$k]) { $amt = Parse-NumVal $row.$k; if ($amt -gt 0) { break } }
                }
                if ($amt -le 0) { continue }

                $p54c = Parse-NumVal $(if ($row.PSObject.Properties["divIncomePct"]) { $row.divIncomePct } elseif ($row.PSObject.Properties["p54c"]) { $row.p54c } elseif ($row.PSObject.Properties["ratio54c"]) { $row.ratio54c } else { 0 })
                $pEq  = Parse-NumVal $(if ($row.PSObject.Properties["equalizationPct"]) { $row.equalizationPct } elseif ($row.PSObject.Properties["pEq"]) { $row.pEq } elseif ($row.PSObject.Properties["incomeEqPct"]) { $row.incomeEqPct } else { 0 })
                $pCap = Parse-NumVal $(if ($row.PSObject.Properties["capitalGainPct"]) { $row.capitalGainPct } elseif ($row.PSObject.Properties["pCap"]) { $row.pCap } elseif ($row.PSObject.Properties["capGainPct"]) { $row.capGainPct } else { 0 })
                $pOth = [math]::Max(0.0, [math]::Round(100.0 - $p54c - $pEq - $pCap, 2))

                # 僅在組成比例有效（三項合計 > 0）時寫入，避免空值覆蓋
                if (($p54c + $pEq + $pCap) -gt 0) {
                    if (-not $existingItems.ContainsKey($cd)) { $existingItems[$cd] = @{} }
                    $existingItems[$cd][$exDt] = @{
                        exDate = $exDt
                        amt    = [math]::Round($amt, 4)
                        p54c   = [math]::Round($p54c, 2)
                        pEq    = [math]::Round($pEq, 2)
                        pCap   = [math]::Round($pCap, 2)
                        pOther = $pOth
                        note   = "FundClear"
                    }
                    $fetchedRows++
                }
            }
            Write-Host "  [OK] 成功自 FundClear 寫入 $fetchedRows 筆配息組成紀錄！" -ForegroundColor Green
        }
    } catch {
        Write-Host "  [提示] 該端點未回傳標準 JSON（$($_.Exception.Message)），保留既有基準庫。" -ForegroundColor Yellow
    }
}

# 3. 整理輸出：每檔依除息日遞增排序並寫回 etf_div_composition_db.json
$itemsOut = [ordered]@{}
foreach ($cd in ($existingItems.Keys | Sort-Object)) {
    $sortedDates = @($existingItems[$cd].Keys | Sort-Object)
    $listOut = @()
    foreach ($d in $sortedDates) { $listOut += $existingItems[$cd][$d] }
    if ($listOut.Count -gt 0) { $itemsOut[$cd] = $listOut }
}

$finalObj = [ordered]@{
    format    = "ETF_DIV_COMPOSITION_DB_V1"
    updatedAt = $todayStr
    source    = "集保結算所 FundClear ETF 觀測站（含歷史保護合併）"
    count     = $itemsOut.Count
    items     = $itemsOut
}

$jsonStr = $finalObj | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($outDbPath, $jsonStr, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "==================================================================" -ForegroundColor Green
Write-Host "  完成！etf_div_composition_db.json 目前共收錄 $($itemsOut.Count) 檔 ETF（本次新增/更新 $fetchedRows 筆）" -ForegroundColor Green
Write-Host "==================================================================" -ForegroundColor Green
