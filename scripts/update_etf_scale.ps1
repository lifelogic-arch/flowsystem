param(
    [int]$Year = 0,
    [string]$Months = "",
    [string]$Codes = "ALL",
    [string]$Mode = "1"
)
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  ETF 規模 / 受益人數 / 發行股數 本機雙軌抓取工具 (方案 A)" -ForegroundColor Cyan
Write-Host "  資料源：SITCA 投信投顧公會歷史月報 ＋ 證交所 MIS ＋ 集保 TDCC" -ForegroundColor DarkCyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

# 自動以台灣時間 (UTC+8) 推算目標年月：未指定時自動抓「上個月 ＋ 本月」以涵蓋 SITCA 月報與最新週報
$twNow = [System.DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).DateTime
$prevDt = $twNow.AddMonths(-1)

$targetYmPairs = @()
if ($Year -gt 0 -and $Months.Trim()) {
    $monthExpr = $Months.Trim()
    if ($monthExpr -match "^(\d+)\s*-\s*(\d+)$") {
        $sM = [int]$matches[1]; $eM = [int]$matches[2]
        for ($m = $sM; $m -le $eM; $m++) { if ($m -ge 1 -and $m -le 12) { $targetYmPairs += @{ y = $Year; m = $m } } }
    } else {
        $monthExpr.Split(",") | ForEach-Object {
            $n = 0; if ([int]::TryParse($_.Trim(), [ref]$n) -and $n -ge 1 -and $n -le 12) { $targetYmPairs += @{ y = $Year; m = $n } }
        }
    }
}
if ($targetYmPairs.Count -eq 0) {
    $targetYmPairs = @(
        @{ y = $prevDt.Year; m = $prevDt.Month },
        @{ y = $twNow.Year;  m = $twNow.Month }
    )
}
$year = $twNow.Year
$months = @($targetYmPairs | ForEach-Object { $_.m })

$rawCodes = if ($Codes.Trim()) { $Codes.Trim() } else { "ALL" }
$isAllMode = ($rawCodes.Trim().ToUpper() -eq "ALL")
$codes = if ($isAllMode) { @("ALL") } else { @($rawCodes.Split(",") | ForEach-Object { $_.Trim().ToUpper() } | Where-Object { $_ -ne "" }) }
$mode = switch ($Mode.Trim()) { "2" { "sitca" } "3" { "twse_tdcc" } default { "auto" } }
Write-Host ("[自動排程參數] 目標年月：{0} ｜ 標的：{1} ｜ 模式：{2}" -f (($targetYmPairs | ForEach-Object { "{0:D4}-{1:D2}" -f $_.y, $_.m }) -join ", "), $rawCodes, $mode) -ForegroundColor Cyan
Write-Host ""

function Get-RespUtf8($resp) {
    try {
        if ($resp -and $resp.RawContentStream) {
            $ms = New-Object System.IO.MemoryStream
            if ($resp.RawContentStream.CanSeek) { $resp.RawContentStream.Position = 0 }
            $resp.RawContentStream.CopyTo($ms)
            $bytes = $ms.ToArray()
            $ms.Dispose()
            if ($bytes.Length -gt 0) {
                return [System.Text.Encoding]::UTF8.GetString($bytes)
            }
        }
    } catch {}
    return [string]$resp.Content
}

$script:GlobalCatalog = @{}

function Parse-SitcaHtml($htmlText, $codeList) {
    $res = @{}
    $codeArr = @($codeList)
    $matchAll = ($codeArr -contains "ALL")
    $codeSet = @{}; foreach ($c in $codeArr) { $codeSet[[string]$c] = $true }
    $rowMatches = [regex]::Matches($htmlText, "(?is)<tr[^>]*>(.*?)</tr>")
    $idxCode = -1; $idxName = -1; $idxType = -1; $idxScale = -1; $idxShares = -1; $idxTotH = -1; $idxNatH = -1; $idxCorpH = -1
    foreach ($rm in $rowMatches) {
        $cellMatches = [regex]::Matches($rm.Groups[1].Value, "(?is)<t[hd][^>]*>(.*?)</t[hd]>")
        if ($cellMatches.Count -lt 8) { continue }
        $cells = @()
        foreach ($cm in $cellMatches) {
            $t = [regex]::Replace($cm.Groups[1].Value, "<[^>]+>", "")
            $t = [System.Net.WebUtility]::HtmlDecode($t)
            $t = $t.Replace([char]0x00A0, " ").Trim()
            $cells += $t
        }
        if ($idxCode -eq -1 -and (($cells -join "|") -like "*證券代號*" -or ($cells -join "|") -like "*基金規模*")) {
            for ($i = 0; $i -lt $cells.Count; $i++) {
                $h = $cells[$i]
                if ($h -like "*證券代號*") { $idxCode = $i }
                elseif ($h -like "*證券簡稱*") { $idxName = $i }
                elseif ($h -eq "類型") { $idxType = $i }
                elseif ($h -like "*基金規模*" -and ($h -like "*台幣*" -or $idxScale -eq -1)) { $idxScale = $i }
                elseif ($h -like "*受益權單位數*") { $idxShares = $i }
                elseif ($h -like "*總受益人數*") { $idxTotH = $i }
                elseif ($h -like "*自然人*受益人*") { $idxNatH = $i }
                elseif ($h -like "*法人*受益人*") { $idxCorpH = $i }
            }
            continue
        }
        if ($idxCode -eq -1 -and $cells.Count -ge 17 -and ($cells[2] -match "^00[0-9]{2,4}[A-Z]{0,2}$")) {
            $idxCode = 2; $idxName = 3; $idxType = 6; $idxScale = 8; $idxShares = 13; $idxNatH = 14; $idxCorpH = 15; $idxTotH = 16
        }
        if ($idxCode -ne -1 -and $idxCode -lt $cells.Count) {
            $cd = $cells[$idxCode].Trim().ToUpper()
            if ($cd -notmatch "^[0-9]{4,6}[A-Z]{0,2}$") { continue }
            $nm = if ($idxName -ge 0 -and $idxName -lt $cells.Count) { $cells[$idxName].Trim() } else { "" }
            $tpRaw = if ($idxType -ge 0 -and $idxType -lt $cells.Count) { $cells[$idxType].Trim() } else { "" }
            $distCode = ""; $distLabel = ""
            if ($tpRaw -like "*不分配*") { $distCode = "NODIST"; $distLabel = "不配息" }
            elseif ($tpRaw -like "*月配*") { $distCode = "MONTHLY"; $distLabel = "月配" }
            elseif ($tpRaw -like "*季配*") { $distCode = "QUARTERLY"; $distLabel = "季配" }
            elseif ($tpRaw -like "*半年配*" -or $tpRaw -like "*兩次*") { $distCode = "SEMI"; $distLabel = "半年配" }
            elseif ($tpRaw -like "*年配*") { $distCode = "ANNUAL"; $distLabel = "年配" }
            elseif ($tpRaw -like "*分配*") { $distCode = "DIST"; $distLabel = "配息" }
            if ($nm -or $distCode) {
                $script:GlobalCatalog[$cd] = @{ name = $nm; dist = $distCode; distLabel = $distLabel }
            }
            if (-not $matchAll -and -not $codeSet.ContainsKey($cd)) { continue }
            $toInt = { param($s) $d = [regex]::Replace([string]$s, "[^0-9.-]", ""); if ($d) { [int64][math]::Round([double]$d) } else { 0 } }
            $sc = if ($idxScale -ge 0 -and $idxScale -lt $cells.Count) { & $toInt $cells[$idxScale] } else { 0 }
            $sh = if ($idxShares -ge 0 -and $idxShares -lt $cells.Count) { & $toInt $cells[$idxShares] } else { 0 }
            $hd = 0
            if ($idxTotH -ge 0 -and $idxTotH -lt $cells.Count) { $hd = & $toInt $cells[$idxTotH] }
            elseif ($idxNatH -ge 0 -or $idxCorpH -ge 0) {
                $nH = if ($idxNatH -ge 0) { & $toInt $cells[$idxNatH] } else { 0 }
                $cH = if ($idxCorpH -ge 0) { & $toInt $cells[$idxCorpH] } else { 0 }
                $hd = $nH + $cH
            }
            if ($sc -gt 0 -or $hd -gt 0 -or $sh -gt 0) {
                $res[$cd] = @{ scale = $sc; holders = $hd; shares = $sh }
            }
        }
    }
    return $res
}

function Fetch-SitcaMonth($yr, $mo, $codeList) {
    $ymStr = "{0:D4}{1:D2}" -f $yr, $mo
    $url = "https://www.sitca.org.tw/ROC/SITCA_ETF/etf_statement2.aspx?txtYM=$ymStr&txtR1=0"
    try {
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $wc.Headers.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        $wc.Headers.Add("Referer", "https://www.sitca.org.tw/ROC/SITCA_ETF/etf_statement.aspx")
        $targetHtml = $wc.DownloadString($url)
        $parsed = Parse-SitcaHtml $targetHtml $codeList
        if ($parsed.Count -eq 0) {
            return @{ ok = $false; notPublished = $true; error = "SITCA 尚無 $yr/$mo 月報（公會尚未公布或無符合標的）" }
        }
        $lastDay = [DateTime]::DaysInMonth($yr, $mo)
        return @{ ok = $true; year = $yr; month = $mo; source = "SITCA 投信投顧公會月報"; dataDate = ("{0:D4}-{1:D2}-{2:D2}" -f $yr, $mo, $lastDay); items = $parsed }
    } catch {
        return @{ ok = $false; notPublished = $false; error = $_.Exception.Message }
    }
}

function Fetch-TwseTdccLatest($yr, $mo, $codeList) {
    $tdccMap = @{}; $misMap = @{}; $tdccDate = ""
    $codeArr = @($codeList)
    $matchAll = ($codeArr -contains "ALL")
    $codeSet = @{}; foreach ($c in $codeArr) { $codeSet[[string]$c] = $true }
    try {
        Write-Host "  -> 下載集保 TDCC 每週股權分散總表..." -ForegroundColor Gray
        $wc = New-Object System.Net.WebClient
        $wc.Encoding = [System.Text.Encoding]::UTF8
        $csvText = $wc.DownloadString("https://smart.tdcc.com.tw/opendata/getOD.ashx?id=1-5")
        $pattern = if ($matchAll) { "(?mi)^(\d{8}),\s*(00[0-9]{2,4}[A-Z]{0,2})\s*,\s*17\s*,\s*(\d+)\s*,\s*(\d+)" } else { $esc = ($codeArr | ForEach-Object { [regex]::Escape([string]$_) }) -join "|"; "(?mi)^(\d{8}),\s*(" + $esc + ")\s*,\s*17\s*,\s*(\d+)\s*,\s*(\d+)" }
        $ms = [regex]::Matches($csvText, $pattern)
        foreach ($m in $ms) {
            $dt = $m.Groups[1].Value; $cd = $m.Groups[2].Value.Trim().ToUpper()
            if ($dt.Length -eq 8) { $tdccDate = "$($dt.Substring(0,4))-$($dt.Substring(4,2))-$($dt.Substring(6,2))" }
            $tdccMap[$cd] = @{ holders = [int64]$m.Groups[3].Value; shares = [int64]$m.Groups[4].Value }
        }
    } catch { Write-Host "  [警告] 集保下載異常: $($_.Exception.Message)" -ForegroundColor Yellow }

    $finalDate = if ($tdccDate) { $tdccDate } else { (Get-Date).ToString("yyyy-MM-dd") }
    if ($finalDate -match "^(\d{4})-(\d{2})-\d{2}$") {
        $snapYr = [int]$Matches[1]; $snapMo = [int]$Matches[2]
        if ($snapYr -ne [int]$yr -or $snapMo -ne [int]$mo) {
            return @{ ok = $false; error = "證交所/集保最新週報基準日為 $finalDate，與目標 $yr 年 $mo 月不符，已阻擋寫入以防汙染歷史月份" }
        }
    }

    try {
        Write-Host "  -> 下載證交所 MIS ETF 發行單位數與淨值..." -ForegroundColor Gray
        $etfJson = Invoke-RestMethod -Uri "https://mis.twse.com.tw/stock/data/all_etf.txt" -TimeoutSec 20 -Headers @{ "User-Agent" = "Mozilla/5.0"; "Referer" = "https://mis.twse.com.tw/" }
        if ($etfJson.a1) {
            foreach ($grp in $etfJson.a1) {
                foreach ($it in $grp.msgArray) {
                    $cd = ([string]$it.a).Trim().ToUpper()
                    if (-not $matchAll -and -not $codeSet.ContainsKey($cd)) { continue }
                    $uStr = ([string]$it.c).Replace(",", "").Trim()
                    $units = 0.0
                    if ($uStr) { [void][double]::TryParse($uStr, [ref]$units) }
                    $nav = 0.0
                    if ($it.f -and [double]::TryParse([string]$it.f, [ref]$nav) -and $nav -gt 0) {}
                    elseif ($it.g) { [void][double]::TryParse([string]$it.g, [ref]$nav) }
                    $shVal = if ($units -gt 0) { [int64][math]::Round($units) } else { 0 }
                    $misMap[$cd] = @{ shares = $shVal; nav = $nav }
                }
            }
        }
    } catch { Write-Host "  [警告] 證交所 MIS 異常: $($_.Exception.Message)" -ForegroundColor Yellow }

    $items = @{}
    $targetKeys = if ($matchAll) { @($misMap.Keys) + @($tdccMap.Keys) | Sort-Object -Unique } else { $codeArr }
    foreach ($c in $targetKeys) {
        $t = $tdccMap[$c]; $m = $misMap[$c]
        $shares = if ($m -and $m.shares -gt 0) { $m.shares } elseif ($t -and $t.shares -gt 0) { $t.shares } else { 0 }
        $holders = if ($t) { $t.holders } else { 0 }
        $nav = if ($m -and $m.nav -gt 0) { $m.nav } else { 0 }
        $scale = if ($shares -gt 0 -and $nav -gt 0) { [int64][math]::Round($shares * $nav) } else { 0 }
        if ($scale -gt 0 -or $holders -gt 0 -or $shares -gt 0) {
            $items[$c] = @{ scale = $scale; holders = $holders; shares = $shares }
        }
    }
    return @{ ok = ($items.Count -gt 0); year = $yr; month = $mo; source = "證交所 MIS ＋ 集保 TDCC 最新週報 (本機直連)"; dataDate = $finalDate; items = $items }
}

function Fetch-MonthDividends($yr, $mo) {
    $divMap = @{}
    $lastDay = [DateTime]::DaysInMonth([int]$yr, [int]$mo)
    $startYmd = "{0:D4}{1:D2}01" -f [int]$yr, [int]$mo
    $endYmd = "{0:D4}{1:D2}{2:D2}" -f [int]$yr, [int]$mo, $lastDay

    # 1. 證交所 TWSE 除權除息計算結果表 (上市 ETF)
    try {
        $twseUrl = "https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=$startYmd&endDate=$endYmd&response=json"
        $twseJson = Invoke-RestMethod -Uri $twseUrl -TimeoutSec 20 -Headers @{ "User-Agent" = "Mozilla/5.0"; "Referer" = "https://www.twse.com.tw/" }
        if ($twseJson -and $twseJson.data) {
            $idxCd = 1; $idxVal = 5; $idxType = 6
            if ($twseJson.fields) {
                for ($i = 0; $i -lt $twseJson.fields.Count; $i++) {
                    $fn = [string]$twseJson.fields[$i]
                    if ($fn -like "*代號*") { $idxCd = $i }
                    elseif ($fn -like "*息值*" -or $fn -like "*現金股利*") { $idxVal = $i }
                    elseif ($fn -like "*權/息*" -or $fn -like "*權息*") { $idxType = $i }
                }
            }
            foreach ($row in $twseJson.data) {
                if ($row.Count -le $idxVal) { continue }
                $cd = ([string]$row[$idxCd]).Trim().ToUpper()
                if ($cd -notmatch "^00[0-9]{2,4}[A-Z]{0,2}$") { continue }
                if ($idxType -lt $row.Count) {
                    $tp = ([string]$row[$idxType]).Trim()
                    if ($tp -and $tp -notlike "*息*") { continue }
                }
                $dStr = [regex]::Replace([string]$row[$idxVal], "[^0-9.]", "")
                $dVal = 0.0
                if ($dStr -and [double]::TryParse($dStr, [ref]$dVal) -and $dVal -gt 0) {
                    if ($divMap.ContainsKey($cd)) { $divMap[$cd] = [math]::Round($divMap[$cd] + $dVal, 4) }
                    else { $divMap[$cd] = [math]::Round($dVal, 4) }
                }
            }
        }
    } catch {}

    # 2. 櫃買中心 TPEx 除權除息計算結果表 (上櫃債券/股票 ETF)
    try {
        $rocYr = [int]$yr - 1911
        $sRoc = "{0}/{1:D2}/01" -f $rocYr, [int]$mo
        $eRoc = "{0}/{1:D2}/{2:D2}" -f $rocYr, [int]$mo, $lastDay
        $tpexUrl = "https://www.tpex.org.tw/www/zh-tw/exRight/dailyQoq?startDate=$sRoc&endDate=$eRoc&response=json"
        $tpexJson = Invoke-RestMethod -Uri $tpexUrl -TimeoutSec 20 -Headers @{ "User-Agent" = "Mozilla/5.0"; "Referer" = "https://www.tpex.org.tw/" }
        $tpexRows = $null; $tpexFields = $null
        if ($tpexJson -and $tpexJson.tables -and $tpexJson.tables.Count -gt 0) {
            $tpexRows = $tpexJson.tables[0].data
            $tpexFields = $tpexJson.tables[0].fields
        } elseif ($tpexJson -and $tpexJson.aaData) {
            $tpexRows = $tpexJson.aaData
        }
        if ($tpexRows) {
            $idxCd = 1; $idxDiv = 10
            if ($tpexFields) {
                for ($i = 0; $i -lt $tpexFields.Count; $i++) {
                    $fn = [string]$tpexFields[$i]
                    if ($fn -like "*代號*") { $idxCd = $i }
                    elseif ($fn -like "*現金股利*" -or $fn -like "*息值*") { $idxDiv = $i }
                }
            }
            foreach ($row in $tpexRows) {
                if ($row.Count -le $idxDiv) { continue }
                $cd = ([string]$row[$idxCd]).Trim().ToUpper()
                if ($cd -notmatch "^00[0-9]{2,4}[A-Z]{0,2}$") { continue }
                $dStr = [regex]::Replace([string]$row[$idxDiv], "[^0-9.]", "")
                $dVal = 0.0
                if ($dStr -and [double]::TryParse($dStr, [ref]$dVal) -and $dVal -gt 0) {
                    if ($divMap.ContainsKey($cd)) { $divMap[$cd] = [math]::Round($divMap[$cd] + $dVal, 4) }
                    else { $divMap[$cd] = [math]::Round($dVal, 4) }
                }
            }
        }
    } catch {}

    return $divMap
}

$nowDt = Get-Date
$nowYmIdx = $nowDt.Year * 12 + $nowDt.Month
$batches = @()
foreach ($ymPair in $targetYmPairs) {
    $year = [int]$ymPair.y
    $mo = [int]$ymPair.m
    $scopeLabel = if ($isAllMode) { "全台 ETF (ALL)" } else { "共 $($codes.Count) 檔標的" }
    Write-Host ">>> 正在抓取 $year 年 $mo 月（$scopeLabel）..." -ForegroundColor Green
    $res = $null
    if ($mode -eq "sitca" -or $mode -eq "auto") {
        $res = Fetch-SitcaMonth $year $mo $codes
        if ($res.ok) {
            Write-Host "  [OK] SITCA 月報取得 $($res.items.Count) 檔（基準日: $($res.dataDate)）！" -ForegroundColor Green
        } else {
            Write-Host "  [提示] SITCA 未取得 $year 年 $mo 月：$($res.error)" -ForegroundColor Yellow
        }
    }
    if ((-not $res -or -not $res.ok) -and ($mode -eq "twse_tdcc" -or $mode -eq "auto")) {
        $targetYmIdx = ([int]$year) * 12 + ([int]$mo)
        if ($mode -eq "auto" -and $targetYmIdx -lt ($nowYmIdx - 1)) {
            Write-Host "  [跳過] $year 年 $mo 月屬於歷史月份，不可使用最新週報替代，已保護跳過。" -ForegroundColor DarkYellow
        } else {
            Write-Host "  -> 嘗試切換證交所/集保最新週報（將驗證週報日期是否屬於 $year 年 $mo 月）..." -ForegroundColor Cyan
            $res = Fetch-TwseTdccLatest $year $mo $codes
            if ($res.ok) {
                Write-Host "  [OK] 證交所/集保週報取得 $($res.items.Count) 檔（基準日: $($res.dataDate)）！" -ForegroundColor Green
            } else {
                Write-Host "  [跳過] $($res.error)" -ForegroundColor Yellow
            }
        }
    }
    if ($res -and $res.ok) {
        $divMap = Fetch-MonthDividends $year $mo
        $divHits = 0
        foreach ($k in @($res.items.Keys)) {
            if ($divMap.ContainsKey($k)) {
                $res.items[$k]["div"] = $divMap[$k]
                $divHits++
            }
        }
        if ($divHits -gt 0) {
            Write-Host "  [配息] 證交所/櫃買除息表比對成功，寫入 $divHits 檔當月配息！" -ForegroundColor Cyan
        }
        $batches += $res
    }
}

if ($batches.Count -gt 0) {
    $bundle = @{ format = "ETF_SCALE_LOCAL_SYNC_V1"; generatedAt = (Get-Date).ToString("o"); batches = $batches }
    $jsonOut = $bundle | ConvertTo-Json -Depth 6 -Compress
    $outPath = Join-Path (Get-Location) "etf_scale_sync.json"
    [System.IO.File]::WriteAllText($outPath, $jsonOut, (New-Object System.Text.UTF8Encoding($false)))

    # 同步累積合併至網站共享靜態資料庫 etf_scale_db.json（推上 GitHub Pages 即供所有使用者免工具一鍵抓取）
    $dbPath = Join-Path (Get-Location) "etf_scale_db.json"
    $dbObj = @{ format = "ETF_SCALE_DB_V1"; updatedAt = (Get-Date).ToString("o"); catalog = @{}; months = @{} }
    if (Test-Path -LiteralPath $dbPath) {
        try {
            $oldDb = Get-Content -LiteralPath $dbPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($oldDb.catalog) {
                $oldDb.catalog.PSObject.Properties | ForEach-Object { $dbObj.catalog[$_.Name] = $_.Value }
            }
            if ($oldDb.months) {
                $oldDb.months.PSObject.Properties | ForEach-Object { $dbObj.months[$_.Name] = $_.Value }
            }
        } catch {}
    }
    foreach ($ck in $script:GlobalCatalog.Keys) {
        $dbObj.catalog[$ck] = $script:GlobalCatalog[$ck]
    }
    # 預先掃描既有歷史月份，建立每檔 ETF 最近一次有效非 0 受益人數快取（供雲端 TDCC 逾時時防歸零墊底）
    $latestValidHolders = @{}
    $sortedOldYms = @($dbObj.months.Keys | Sort-Object)
    foreach ($oym in $sortedOldYms) {
        $om = $dbObj.months[$oym]
        if ($om -and $om.items) {
            $om.items.PSObject.Properties | ForEach-Object {
                $hv = 0
                try { $hv = [int64]$_.Value.holders } catch { $hv = 0 }
                if ($hv -gt 0) { $latestValidHolders[$_.Name] = $hv }
            }
        }
    }

    foreach ($b in $batches) {
        $ymKey = "{0:D4}-{1:D2}" -f [int]$b.year, [int]$b.month
        $existingMonth = $dbObj.months[$ymKey]
        $mergedItems = @{}
        if ($existingMonth -and $existingMonth.items) {
            $existingMonth.items.PSObject.Properties | ForEach-Object { $mergedItems[$_.Name] = $_.Value }
        }
        $preservedHoldersCnt = 0
        foreach ($k in $b.items.Keys) {
            $newIt = $b.items[$k]
            $oldIt = $mergedItems[$k]

            $nScale   = try { [double]$newIt.scale } catch { 0 }
            $nShares  = try { [double]$newIt.shares } catch { 0 }
            $nHolders = try { [int64]$newIt.holders } catch { 0 }
            $nDiv     = try { [double]$newIt.div } catch { 0 }

            $oScale   = if ($oldIt) { try { [double]$oldIt.scale } catch { 0 } } else { 0 }
            $oShares  = if ($oldIt) { try { [double]$oldIt.shares } catch { 0 } } else { 0 }
            $oHolders = if ($oldIt) { try { [int64]$oldIt.holders } catch { 0 } } else { 0 }
            $oDiv     = if ($oldIt) { try { [double]$oldIt.div } catch { 0 } } else { 0 }

            # 欄位級「禁止以 0 覆蓋」保護：若雲端 TDCC 逾時導致 holders=0，優先保留當月舊值，其次沿用上期最近有效人數
            if ($nHolders -le 0) {
                if ($oHolders -gt 0) {
                    $nHolders = $oHolders
                    $preservedHoldersCnt++
                } elseif ($latestValidHolders.ContainsKey($k)) {
                    $nHolders = $latestValidHolders[$k]
                    $preservedHoldersCnt++
                }
            } else {
                $latestValidHolders[$k] = $nHolders
            }
            if ($nScale -le 0 -and $oScale -gt 0)   { $nScale = $oScale }
            if ($nShares -le 0 -and $oShares -gt 0) { $nShares = $oShares }
            if ($nDiv -le 0 -and $oDiv -gt 0)       { $nDiv = $oDiv }

            $mergedItems[$k] = @{
                scale   = $nScale
                shares  = $nShares
                holders = $nHolders
                div     = $nDiv
            }
        }
        if ($preservedHoldersCnt -gt 0) {
            Write-Host ("  [防歸零保護] {0} 共保護／沿用 {1} 檔既有有效受益人數（免受海外 TDCC 逾時歸零影響）" -f $ymKey, $preservedHoldersCnt) -ForegroundColor Yellow
        }
        $dbObj.months[$ymKey] = @{ year = [int]$b.year; month = [int]$b.month; source = $b.source; dataDate = $b.dataDate; items = $mergedItems }
    }
    $dbJson = $dbObj | ConvertTo-Json -Depth 6 -Compress
    [System.IO.File]::WriteAllText($dbPath, $dbJson, (New-Object System.Text.UTF8Encoding($false)))

    try { Set-Clipboard -Value $jsonOut; $clipOk = $true } catch { $clipOk = $false }
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host "  抓取成功！已同步更新兩個檔案：" -ForegroundColor Green
    Write-Host "  1. 本機同步檔：$outPath" -ForegroundColor Green
    Write-Host "  2. 網站共享庫：$dbPath （推上 GitHub Pages 即可供全體使用者一鍵抓取）" -ForegroundColor Cyan
    if ($clipOk) { Write-Host "  [已自動複製到剪貼簿] 回網頁按『貼上剪貼簿結果』即可匯入！" -ForegroundColor Yellow }
    Write-Host "============================================================" -ForegroundColor Green
} else {
    Write-Host "[失敗] 未取得任何標的數據，請確認網路連線或目標年月是否正確。" -ForegroundColor Red
}