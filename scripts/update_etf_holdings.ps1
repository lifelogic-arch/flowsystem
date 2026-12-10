param(
    [string]$Mode = "INSIGHT"
)
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "  ETF 成分股組成 本機雙軌抓取工具 (產出 etf_holdings_db.json)" -ForegroundColor Cyan
Write-Host "  來源：玩股網全成分股 (台股優先) ＋ MoneyDJ 前10~20大 (海外/債券)" -ForegroundColor DarkCyan
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host ""

$defaultCodes = "2889,00919,009816,009826,0052,00878,0056"
$rawCodes = if ($Mode.Trim()) { $Mode.Trim() } else { "INSIGHT" }
Write-Host ("[自動排程模式] 執行模式：{0}" -f $rawCodes) -ForegroundColor Cyan
$cmdUpper = $rawCodes.Trim().ToUpper()
$isAll = ($cmdUpper -eq "ALL")
$isFeeOnly = ($cmdUpper -eq "FEE")
$isNavBackfill = ($cmdUpper -eq "NAV_BACKFILL")
$isYieldOnly = ($cmdUpper -eq "YIELD" -or $cmdUpper -eq "INSIGHT" -or $isFeeOnly -or $isNavBackfill)

$scriptDir = (Get-Location).Path
$scaleDbPath = Join-Path $scriptDir "etf_scale_db.json"
$outDbPath = Join-Path $scriptDir "etf_holdings_db.json"

$feeTargetCodes = @()
$targetCodes = @()
if ($isFeeOnly) {
    Write-Host "[模式] 專抓全市場 ETF 費用率（MoneyDJ Basic0004 實際總費用率 ＋ 新股表定經保費，保留現有成分股）..." -ForegroundColor Cyan
    if (Test-Path -LiteralPath $scaleDbPath) {
        try {
            $sDb = Get-Content -LiteralPath $scaleDbPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($sDb.catalog) { $feeTargetCodes = @($sDb.catalog.PSObject.Properties.Name | Sort-Object -Unique) }
        } catch {}
    }
    if ($feeTargetCodes.Count -eq 0) {
        $feeTargetCodes = @($defaultCodes.Split(",") | ForEach-Object { $_.Trim().ToUpper() } | Where-Object { $_ -ne "" })
    }
} elseif ($isYieldOnly) {
    Write-Host "[模式] 僅更新台股殖利率與進階追蹤指標（保留現有成分股與費用率清單）..." -ForegroundColor Cyan
} elseif ($isAll) {
    if (Test-Path -LiteralPath $scaleDbPath) {
        try {
            $sDb = Get-Content -LiteralPath $scaleDbPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($sDb.catalog) {
                $targetCodes = @($sDb.catalog.PSObject.Properties.Name | Sort-Object -Unique)
            }
        } catch { Write-Host "[警告] 無法讀取 etf_scale_db.json: $($_.Exception.Message)" -ForegroundColor Yellow }
    }
    if ($targetCodes.Count -eq 0) {
        Write-Host "[提示] 同目錄找不到 etf_scale_db.json，改用預設清單。" -ForegroundColor Yellow
        $targetCodes = @($defaultCodes.Split(",") | ForEach-Object { $_.Trim().ToUpper() } | Where-Object { $_ -ne "" })
    }
} else {
    $targetCodes = @($rawCodes.Split(",") | ForEach-Object { $_.Trim().ToUpper() } | Where-Object { $_ -ne "" })
}

$existingItems = @{}
$stockYields = @{}
$stockYtdTotalRet = @{}
$stockIndustries = @{}
$stockCloses = @{}
$stockNames = @{}
$insights = @{ updatedAt = $todayStr; sitcaYm = ""; sitcaFlow = @{}; etfNav = @{}; tdccDate = ""; tdcc = @{}; instiDate = ""; insti = @{}; expenseYear = ""; expenseRatio = @{} }
if (Test-Path -LiteralPath $outDbPath) {
    try {
        $oldDb = Get-Content -LiteralPath $outDbPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($oldDb -and $oldDb.items) {
            foreach ($prop in $oldDb.items.PSObject.Properties) { $existingItems[$prop.Name] = $prop.Value }
        }
        if ($oldDb -and $oldDb.stockYields) {
            foreach ($prop in $oldDb.stockYields.PSObject.Properties) { $stockYields[$prop.Name] = [double]$prop.Value }
        }
        if ($oldDb -and $oldDb.stockYtdTotalRet) {
            foreach ($prop in $oldDb.stockYtdTotalRet.PSObject.Properties) { $stockYtdTotalRet[$prop.Name] = [double]$prop.Value }
        }
        if ($oldDb -and $oldDb.stockIndustries) {
            foreach ($prop in $oldDb.stockIndustries.PSObject.Properties) { $stockIndustries[$prop.Name] = [string]$prop.Value }
        }
        if ($oldDb -and $oldDb.insights) {
            if ($oldDb.insights.sitcaYm) { $insights.sitcaYm = [string]$oldDb.insights.sitcaYm }
            if ($oldDb.insights.tdccDate) { $insights.tdccDate = [string]$oldDb.insights.tdccDate }
            if ($oldDb.insights.instiDate) { $insights.instiDate = [string]$oldDb.insights.instiDate }
            if ($oldDb.insights.expenseYear) { $insights.expenseYear = [string]$oldDb.insights.expenseYear }
            foreach ($sec in @("sitcaFlow","etfNav","tdcc","insti","expenseRatio")) {
                if ($oldDb.insights.$sec) {
                    foreach ($p in $oldDb.insights.$sec.PSObject.Properties) { $insights[$sec][$p.Name] = $p.Value }
                }
            }
        }
    } catch {}
}

$headers = @{ "User-Agent" = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36"; "Accept-Language" = "zh-TW,zh;q=0.9,en;q=0.8" }
$todayStr = [System.DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString("yyyy-MM-dd")

function Get-Utf8WebHtml($url, $referer = "") {
    $reqHeaders = @{}
    foreach ($hk in $headers.Keys) { $reqHeaders[$hk] = $headers[$hk] }
    if ($referer) { $reqHeaders["Referer"] = $referer }
    $iwrParams = @{ Uri = $url; Headers = $reqHeaders; TimeoutSec = 20; UseBasicParsing = $true }
    if ($PSVersionTable.PSVersion.Major -ge 6) { $iwrParams["SkipCertificateCheck"] = $true }
    $resp = Invoke-WebRequest @iwrParams
    if ($resp -and $resp.RawContentStream) {
        $ms = New-Object System.IO.MemoryStream
        if ($resp.RawContentStream.CanSeek) { $resp.RawContentStream.Position = 0 }
        $resp.RawContentStream.CopyTo($ms)
        $bytes = $ms.ToArray()
        $ms.Dispose()
        return [System.Text.Encoding]::UTF8.GetString($bytes)
    }
    return [string]$resp.Content
}

function Fetch-WantGooHoldings($code) {
    $list = @()
    try {
        $url = "https://www.wantgoo.com/stock/etf/$code/constituent"
        $html = Get-Utf8WebHtml $url
        $rows = [regex]::Matches($html, '(?is)<tr[^>]*>\s*<td[^>]*>(.*?)</td>\s*<td[^>]*>(.*?)</td>\s*<td[^>]*>(.*?)</td>')
        foreach ($r in $rows) {
            $c1 = [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($r.Groups[1].Value, '<[^>]+>', ''))).Trim()
            $c2 = [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($r.Groups[2].Value, '<[^>]+>', ''))).Trim()
            $c3 = ([regex]::Replace($r.Groups[3].Value, '<[^>]+>', '')).Replace('%','').Replace(',','').Trim()
            $w = 0.0
            if ([double]::TryParse($c3, [ref]$w) -and $w -gt 0 -and $w -le 100) {
                if ($c1 -match '^[0-9A-Za-z\.]{2,10}$') {
                    $list += [pscustomobject]@{ code = $c1.ToUpper(); name = $c2; weight = [math]::Round($w, 2) }
                } elseif ($c2 -match '^[0-9A-Za-z\.]{2,10}$') {
                    $list += [pscustomobject]@{ code = $c2.ToUpper(); name = $c1; weight = [math]::Round($w, 2) }
                }
            }
        }
    } catch {}
    return $list
}

function Fetch-MoneyDjHoldings($code) {
    $list = @()
    $suffixes = @(".TW", ".TWO")
    foreach ($suf in $suffixes) {
        try {
            $url = "https://www.moneydj.com/ETF/X/Basic/Basic0007B.xdjhtm?etfid=$code$suf"
            $html = Get-Utf8WebHtml $url
            $rows = [regex]::Matches($html, '(?is)<tr[^>]*>\s*<td[^>]*class="[^"]*col05[^"]*"[^>]*>(.*?)</td>\s*<td[^>]*>(.*?)</td>')
            if ($rows.Count -eq 0) {
                $rows = [regex]::Matches($html, '(?is)<tr[^>]*>\s*<td[^>]*>\s*<a[^>]*>(.*?)</a>\s*</td>\s*<td[^>]*>\s*([0-9]+\.?[0-9]*)\s*%?\s*</td>')
            }
            foreach ($r in $rows) {
                $rawName = [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($r.Groups[1].Value, '<[^>]+>', ''))).Trim()
                $wStr = ([regex]::Replace($r.Groups[2].Value, '<[^>]+>', '')).Replace('%','').Replace(',','').Trim()
                $w = 0.0
                if ($rawName -and [double]::TryParse($wStr, [ref]$w) -and $w -gt 0 -and $w -le 100) {
                    $sCode = ""
                    $sName = $rawName
                    if ($rawName -match '^(.*?)\s*[\(（]([0-9A-Za-z\.\-_]{2,18})[\)）]\s*$') {
                        $sName = $matches[1].Trim()
                        $sCode = $matches[2].ToUpper()
                    } elseif ($rawName -match '^([0-9A-Za-z\.]{2,10})\s+(.+)$') {
                        $sCode = $matches[1].ToUpper(); $sName = $matches[2].Trim()
                    }
                    $list += [pscustomobject]@{ code = $sCode; name = $sName; weight = [math]::Round($w, 2) }
                }
            }
            if ($list.Count -gt 0) { break }
        } catch {}
    }
    return $list
}

$okCount = 0
$idx = 0
foreach ($code in $targetCodes) {
    $idx++
    Write-Host ("[{0}/{1}] 抓取 {2} 成分股..." -f $idx, $targetCodes.Count, $code) -NoNewline
    $isBondOrFx = ($code -match '[BDUKC]$')
    $holdings = @()
    $srcName = ""

    if (-not $isBondOrFx) {
        $holdings = Fetch-WantGooHoldings $code
        if ($holdings.Count -gt 0) { $srcName = "WantGoo" }
    }
    if ($holdings.Count -eq 0) {
        $holdings = Fetch-MoneyDjHoldings $code
        if ($holdings.Count -gt 0) { $srcName = "MoneyDJ" }
    }

    if ($holdings.Count -gt 0) {
        $holdings = @($holdings | Sort-Object -Property @{ Expression = { [double]$_.weight }; Descending = $true })
        $cap = if ($isBondOrFx) { 20 } else { 60 }
        if ($holdings.Count -gt $cap) { $holdings = @($holdings[0..($cap - 1)]) }
        $cov = 0.0
        foreach ($h in $holdings) { $cov += [double]$h.weight }
        $existingItems[$code] = @{
            updatedAt = $todayStr
            source = $srcName
            totalCount = $holdings.Count
            coveragePct = [math]::Round([math]::Min(100.0, $cov), 2)
            holdings = $holdings
        }
        $okCount++
        Write-Host (" OK ({0} 檔 / 涵蓋 {1}% / {2})" -f $holdings.Count, [math]::Round([math]::Min(100.0, $cov), 1), $srcName) -ForegroundColor Green
    } else {
        Write-Host " 略過 (查無公開明細)" -ForegroundColor DarkGray
    }
    Start-Sleep -Milliseconds 260
}

Write-Host ""
Write-Host "[殖利率] 同步抓取證交所 (TWSE) 與櫃買中心 (TPEx) 官方個股現金殖利率..." -ForegroundColor Cyan
$yieldFreshCount = 0
try {
    $twseJson = Get-Utf8WebHtml "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL"
    $twseList = $twseJson | ConvertFrom-Json
    foreach ($row in $twseList) {
        $sc = ([string]$row.Code).Trim().ToUpper()
        $yv = 0.0
        if ($sc -and [double]::TryParse(([string]$row.DividendYield).Trim(), [ref]$yv) -and $yv -gt 0 -and $yv -lt 60) {
            $stockYields[$sc] = [math]::Round($yv, 2)
            $yieldFreshCount++
        }
    }
    Write-Host "  - TWSE 上市個股殖利率更新完成" -ForegroundColor Green
} catch {
    Write-Host "  - [略過] TWSE OpenAPI 連線異常：$($_.Exception.Message)" -ForegroundColor Yellow
}
try {
    $tpexJson = Get-Utf8WebHtml "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis"
    $tpexList = $tpexJson | ConvertFrom-Json
    foreach ($row in $tpexList) {
        $sc = ([string]($row.SecuritiesCompanyCode)).Trim().ToUpper()
        if (-not $sc) { $sc = ([string]($row.Code)).Trim().ToUpper() }
        $yStr = ([string]($row.YieldRatio)).Trim()
        if (-not $yStr) { $yStr = ([string]($row.DividendYield)).Trim() }
        $yv = 0.0
        if ($sc -and [double]::TryParse($yStr, [ref]$yv) -and $yv -gt 0 -and $yv -lt 60) {
            $stockYields[$sc] = [math]::Round($yv, 2)
            $yieldFreshCount++
        }
    }
    Write-Host "  - TPEx 上櫃個股殖利率更新完成" -ForegroundColor Green
} catch {
    Write-Host "  - [略過] TPEx OpenAPI 連線異常：$($_.Exception.Message)" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "[當年度含息報酬] 採證交所 (TWSE) ＋ 櫃買中心 (TPEx) 官方全市場批次 API 計算台股成分股 YTD 含息報酬..." -ForegroundColor Cyan
try {
    $uniqStockCodes = New-Object System.Collections.Generic.HashSet[string]
    foreach ($etfKey in $existingItems.Keys) {
        $eObj = $existingItems[$etfKey]
        if ($eObj -and $eObj.holdings) {
            foreach ($h in $eObj.holdings) {
                $pc = ([string]$h.code -replace '\.(TW|TWO)$', '').Trim().ToUpper()
                if ($pc -match '^[0-9]{4,6}[A-Z]?$') { [void]$uniqStockCodes.Add($pc) }
            }
        }
    }
    $ytdList = @($uniqStockCodes)
    $nowDt = Get-Date
    $curYr = $nowDt.Year
    $prevYr = $curYr - 1
    $todayYmd = $nowDt.ToString("yyyyMMdd")
    $todaySlash = $nowDt.ToString("yyyy/MM/dd")
    $rocCurYr = $curYr - 1911
    $rocTodaySlash = ("{0}/{1}/{2}" -f $rocCurYr, $nowDt.ToString("MM"), $nowDt.ToString("dd"))

    # 1A. 去年封關日「上市」全市場收盤價 (TWSE MI_INDEX ALLBUT0999)
    $baseCloseMap = @{}
    $twseBaseDate = ""
    $twseBaseCnt = 0
    for ($dBack = 0; $dBack -le 7; $dBack++) {
        $dtObj = (Get-Date -Year $prevYr -Month 12 -Day 31).AddDays(-$dBack)
        $ymd = $dtObj.ToString("yyyyMMdd")
        try {
            $miRaw = Get-Utf8WebHtml ("https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={0}&type=ALLBUT0999&response=json" -f $ymd)
            $miObj = $miRaw | ConvertFrom-Json
            if ($miObj -and $miObj.tables) {
                foreach ($tbl in $miObj.tables) {
                    if ($tbl.fields -and $tbl.data -and $tbl.data.Count -gt 200) {
                        $cIdx = -1; $pIdx = -1
                        for ($fi = 0; $fi -lt $tbl.fields.Count; $fi++) {
                            $fn = ([string]$tbl.fields[$fi]).Trim()
                            if ($cIdx -lt 0 -and $fn -match '證券代號') { $cIdx = $fi }
                            if ($pIdx -lt 0 -and $fn -match '^收盤價$') { $pIdx = $fi }
                        }
                        if ($cIdx -ge 0 -and $pIdx -ge 0) {
                            foreach ($row in $tbl.data) {
                                $sc = ([string]$row[$cIdx]).Trim().ToUpper()
                                $cl = 0.0
                                if ($sc -and [double]::TryParse(([string]$row[$pIdx] -replace ',', ''), [ref]$cl) -and $cl -gt 0) {
                                    $baseCloseMap[$sc] = $cl
                                    $twseBaseCnt++
                                }
                            }
                            if ($twseBaseCnt -gt 200) { $twseBaseDate = $ymd; break }
                        }
                    }
                }
            }
            if ($twseBaseCnt -gt 200) { break }
        } catch {}
    }

    # 1B. 去年封關日「上櫃」全市場收盤價 (TPEx dailyQuotes + 舊版 stk_wn1430 備援)
    $tpexBaseDate = ""
    $tpexBaseCnt = 0
    for ($dBack = 0; $dBack -le 7; $dBack++) {
        $dtObj = (Get-Date -Year $prevYr -Month 12 -Day 31).AddDays(-$dBack)
        $slDt = $dtObj.ToString("yyyy/MM/dd")
        $rocPrevDt = ("{0}/{1}/{2}" -f ($prevYr - 1911), $dtObj.ToString("MM"), $dtObj.ToString("dd"))
        try {
            $tpRaw = Get-Utf8WebHtml ("https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date={0}&response=json" -f $slDt)
            $tpObj = $tpRaw | ConvertFrom-Json
            if ($tpObj -and $tpObj.tables) {
                foreach ($tbl in $tpObj.tables) {
                    if ($tbl.fields -and $tbl.data -and $tbl.data.Count -gt 100) {
                        $cIdx = -1; $pIdx = -1
                        for ($fi = 0; $fi -lt $tbl.fields.Count; $fi++) {
                            $fn = ([string]$tbl.fields[$fi]).Trim()
                            if ($cIdx -lt 0 -and $fn -match '代號') { $cIdx = $fi }
                            if ($pIdx -lt 0 -and $fn -match '^收盤') { $pIdx = $fi }
                        }
                        if ($cIdx -ge 0 -and $pIdx -ge 0) {
                            foreach ($row in $tbl.data) {
                                $sc = ([string]$row[$cIdx]).Trim().ToUpper()
                                $cl = 0.0
                                if ($sc -and [double]::TryParse(([string]$row[$pIdx] -replace ',', ''), [ref]$cl) -and $cl -gt 0) {
                                    if (-not $baseCloseMap.ContainsKey($sc)) { $baseCloseMap[$sc] = $cl }
                                    $tpexBaseCnt++
                                }
                            }
                            if ($tpexBaseCnt -gt 100) { $tpexBaseDate = $slDt; break }
                        }
                    }
                }
            }
            if ($tpexBaseCnt -gt 100) { break }
        } catch {}
        if ($tpexBaseCnt -le 100) {
            try {
                $tpOldRaw = Get-Utf8WebHtml ("https://www.tpex.org.tw/web/stock/aftertrading/otc_quotes_no1430/stk_wn1430_result.php?l=zh-tw&d={0}&se=EW&o=json" -f $rocPrevDt)
                $tpOldObj = $tpOldRaw | ConvertFrom-Json
                if ($tpOldObj -and $tpOldObj.aaData -and $tpOldObj.aaData.Count -gt 100) {
                    foreach ($row in $tpOldObj.aaData) {
                        $sc = ([string]$row[0]).Trim().ToUpper()
                        $cl = 0.0
                        if ($sc -and [double]::TryParse(([string]$row[2] -replace ',', ''), [ref]$cl) -and $cl -gt 0) {
                            if (-not $baseCloseMap.ContainsKey($sc)) { $baseCloseMap[$sc] = $cl }
                            $tpexBaseCnt++
                        }
                    }
                    if ($tpexBaseCnt -gt 100) { $tpexBaseDate = $rocPrevDt; break }
                }
            } catch {}
        }
    }
    Write-Host ("  - 去年封關日收盤價：上市 {0} 檔 ({1}) ＋ 上櫃 {2} 檔 ({3})，共 {4} 檔" -f $twseBaseCnt, $(if ($twseBaseDate) { $twseBaseDate } else { "--" }), $tpexBaseCnt, $(if ($tpexBaseDate) { $tpexBaseDate } else { "--" }), $baseCloseMap.Count) -ForegroundColor DarkCyan

    # 2. 取得最新交易日全市場收盤價、前日漲跌幅與中文股名（證交所 STOCK_DAY_ALL ＋ 櫃買官方 OpenAPI）
    $lastCloseMap = @{}
    try {
        $twseDayRaw = Get-Utf8WebHtml "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL"
        $twseDayArr = $twseDayRaw | ConvertFrom-Json
        foreach ($r in $twseDayArr) {
            $sc = ([string]$r.Code).Trim().ToUpper()
            $nm = ([string]$r.Name).Trim()
            if ($sc -and $nm) { $stockNames[$sc] = $nm }
            $cl = 0.0
            if ($sc -and [double]::TryParse(([string]$r.ClosingPrice -replace ',', ''), [ref]$cl) -and $cl -gt 0) {
                $lastCloseMap[$sc] = $cl
                $chgPct = $null
                $chgRaw = ([string]$r.Change -replace ',', '' -replace '\+', '').Trim()
                $chgVal = 0.0
                if ($chgRaw -ne "" -and [double]::TryParse($chgRaw, [ref]$chgVal)) {
                    $prevCl = $cl - $chgVal
                    if ($prevCl -gt 0) { $chgPct = [Math]::Round(($chgVal / $prevCl) * 100.0, 2) }
                }
                $stockCloses[$sc] = @([Math]::Round($cl, 2), $chgPct)
            }
        }
    } catch {
        Write-Host ("    [提示] TWSE STOCK_DAY_ALL 異常：{0}" -f $_.Exception.Message) -ForegroundColor Yellow
    }
    try {
        $tpexDayRaw = Get-Utf8WebHtml "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes"
        $tpexDayArr = $tpexDayRaw | ConvertFrom-Json
        foreach ($r in $tpexDayArr) {
            $sc = ([string]$r.SecuritiesCompanyCode).Trim().ToUpper()
            $nm = ([string]$r.CompanyName).Trim()
            if ($sc -and $nm) { $stockNames[$sc] = $nm }
            $cl = 0.0
            if ($sc -and [double]::TryParse(([string]$r.Close -replace ',', ''), [ref]$cl) -and $cl -gt 0) {
                $lastCloseMap[$sc] = $cl
                $chgPct = $null
                $chgRaw = ([string]$r.Change -replace ',', '' -replace '\+', '').Trim()
                $chgVal = 0.0
                if ($chgRaw -ne "" -and [double]::TryParse($chgRaw, [ref]$chgVal)) {
                    $prevCl = $cl - $chgVal
                    if ($prevCl -gt 0) { $chgPct = [Math]::Round(($chgVal / $prevCl) * 100.0, 2) }
                }
                $stockCloses[$sc] = @([Math]::Round($cl, 2), $chgPct)
            }
        }
    } catch {
        Write-Host ("    [提示] TPEx quotes 異常：{0}" -f $_.Exception.Message) -ForegroundColor Yellow
    }
    Write-Host ("  - 最新交易日全市場收盤價：{0} 檔" -f $lastCloseMap.Count) -ForegroundColor DarkCyan

    # 3. 取得今年度全市場除權息（權值＋息值：TWSE TWT49U ＋ TPEx exDailyQ）
    $exValMap = @{}
    $twseExCnt = 0
    $twtUrls = @(
        ("https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate={0}0101&endDate={1}&response=json" -f $curYr, $todayYmd),
        ("https://www.twse.com.tw/exchangeReport/TWT49U?response=json&strDate={0}0101&endDate={1}" -f $curYr, $todayYmd)
    )
    foreach ($twtUrl in $twtUrls) {
        if ($twseExCnt -gt 0) { break }
        try {
            $twtRaw = Get-Utf8WebHtml $twtUrl
            $twtObj = $twtRaw | ConvertFrom-Json
            $twtFields = if ($twtObj.fields) { $twtObj.fields } elseif ($twtObj.tables -and $twtObj.tables[0].fields) { $twtObj.tables[0].fields } else { $null }
            $twtData = if ($twtObj.data) { $twtObj.data } elseif ($twtObj.tables -and $twtObj.tables[0].data) { $twtObj.tables[0].data } else { $null }
            if ($twtData -and $twtData.Count -gt 0) {
                $cIdx = 1; $vIdx = 5
                if ($twtFields) {
                    for ($fi = 0; $fi -lt $twtFields.Count; $fi++) {
                        $fn = ([string]$twtFields[$fi]).Trim()
                        if ($fn -match '代號') { $cIdx = $fi }
                        if ($fn -match '權值\+息值') { $vIdx = $fi }
                    }
                }
                foreach ($row in $twtData) {
                    $sc = ([string]$row[$cIdx]).Trim().ToUpper()
                    $ev = 0.0
                    if ($sc -and [double]::TryParse(([string]$row[$vIdx] -replace ',', ''), [ref]$ev) -and $ev -gt 0) {
                        $exValMap[$sc] = ([double]$exValMap[$sc]) + $ev
                        $twseExCnt++
                    }
                }
            }
        } catch {}
    }

    $tpexExCnt = 0
    $tpExUrls = @(
        ("https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate={0}/01/01&endDate={1}&response=json" -f $curYr, $todaySlash),
        ("https://www.tpex.org.tw/web/stock/exright/dailyquo/exDailyQ_result.php?l=zh-tw&d={0}/01/01&ed={1}" -f $rocCurYr, $rocTodaySlash)
    )
    foreach ($tpExUrl in $tpExUrls) {
        if ($tpexExCnt -gt 0) { break }
        try {
            $tpeRaw = Get-Utf8WebHtml $tpExUrl
            $tpeObj = $tpeRaw | ConvertFrom-Json
            $tpeFields = if ($tpeObj.fields) { $tpeObj.fields } elseif ($tpeObj.tables -and $tpeObj.tables[0].fields) { $tpeObj.tables[0].fields } else { $null }
            $tpeData = if ($tpeObj.aaData) { $tpeObj.aaData } elseif ($tpeObj.data) { $tpeObj.data } elseif ($tpeObj.tables -and $tpeObj.tables[0].data) { $tpeObj.tables[0].data } else { $null }
            if ($tpeData -and $tpeData.Count -gt 0) {
                $cIdx = 1; $vIdx = 7
                if ($tpeFields) {
                    for ($fi = 0; $fi -lt $tpeFields.Count; $fi++) {
                        $fn = ([string]$tpeFields[$fi]).Trim()
                        if ($fn -match '代號') { $cIdx = $fi }
                        if ($fn -match '權值\+息值') { $vIdx = $fi }
                    }
                }
                foreach ($row in $tpeData) {
                    $sc = ([string]$row[$cIdx]).Trim().ToUpper()
                    $ev = 0.0
                    if ($sc -and [double]::TryParse(([string]$row[$vIdx] -replace ',', ''), [ref]$ev) -and $ev -gt 0) {
                        $exValMap[$sc] = ([double]$exValMap[$sc]) + $ev
                        $tpexExCnt++
                    }
                }
            }
        } catch {}
    }
    Write-Host ("  - 今年度除權息紀錄：上市 {0} 筆 ＋ 上櫃 {1} 筆（合計涵蓋 {2} 檔）" -f $twseExCnt, $tpexExCnt, $exValMap.Count) -ForegroundColor DarkCyan

    # 4. 本機極速計算全部成分股當年度含息總報酬率（(最新收盤 + 權值息值 - 去年封關) ÷ 去年封關）
    $ytdOk = 0
    foreach ($sc in $ytdList) {
        if ($baseCloseMap.ContainsKey($sc) -and $lastCloseMap.ContainsKey($sc)) {
            $bCl = [double]$baseCloseMap[$sc]
            $lCl = [double]$lastCloseMap[$sc]
            $eVal = if ($exValMap.ContainsKey($sc)) { [double]$exValMap[$sc] } else { 0.0 }
            if ($bCl -gt 0 -and $lCl -gt 0) {
                $ytdPct = (($lCl + $eVal - $bCl) / $bCl) * 100.0
                if ($ytdPct -gt -95 -and $ytdPct -lt 800) {
                    $stockYtdTotalRet[$sc] = [math]::Round($ytdPct, 2)
                    $ytdOk++
                }
            }
        }
    }
    Write-Host ("  - 成分股當年度含息報酬計算完成：{0} / {1} 檔" -f $ytdOk, $ytdList.Count) -ForegroundColor Green
} catch {
    Write-Host "  - [略過] 成分股 YTD 含息報酬批次計算異常：$($_.Exception.Message)" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "[進階追蹤] 同步抓取 SITCA 資金/定額、TWSE 折溢價、TDCC 籌碼、三大法人..." -ForegroundColor Cyan

# 1. TWSE MIS all_etf.txt (即時淨值/折溢價/當日單位數增減)
try {
    $navRaw = ""
    if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
        $navRaw = (& curl.exe -sk --max-time 25 -H "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)" -H "Referer: https://mis.twse.com.tw/stock/index.jsp" "https://mis.twse.com.tw/stock/data/all_etf.txt" 2>$null) -join "`n"
    }
    if (-not $navRaw -or -not $navRaw.Trim().StartsWith("{")) {
        $navRaw = Get-Utf8WebHtml "https://mis.twse.com.tw/stock/data/all_etf.txt" "https://mis.twse.com.tw/stock/index.jsp"
    }
    $navObj = $navRaw | ConvertFrom-Json
    $navArr = if ($navObj.a1) { $navObj.a1 } elseif ($navObj.msgArray) { $navObj.msgArray } else { @() }
    $navCnt = 0
    foreach ($grp in $navArr) {
        $sub = if ($grp.msgArray) { $grp.msgArray } else { @($grp) }
        foreach ($m in $sub) {
            $ec = ([string]$m.a).Trim().ToUpper()
            if ($ec -match '^00[0-9]{2,4}[A-Z]{0,2}$') {
                $insights.etfNav[$ec] = @{
                    price = [string]$m.e
                    estNav = [string]$m.f
                    premPct = [string]$m.g
                    prevNav = [string]$m.h
                    units = [string]$m.c
                    diffUnits = [string]$m.d
                    date = [string]$m.i
                    time = [string]$m.j
                }
                $navCnt++
            }
        }
    }
    Write-Host "  - TWSE 折溢價與淨值更新完成 ($navCnt 檔)" -ForegroundColor Green
} catch { Write-Host "  - [略過] TWSE 折溢價：$($_.Exception.Message)" -ForegroundColor Yellow }

# 1.5 逐日折溢價歷史庫 (etf_nav_history.json)：每日自動追加 TWSE all_etf.txt ＋ 自動向 MoneyDJ 回補近 1 年逐日淨值（v1.2 過濾 2012 過期 BCD 並自動切換 HTML 表格）
try {
    $navHistPath = Join-Path $scriptDir "etf_nav_history.json"
    $taipeiNowNav = [DateTime]::UtcNow.AddHours(8)
    $minValidNavIso = $taipeiNowNav.AddDays(-420).ToString("yyyy-MM-dd")
    $recent180Iso = $taipeiNowNav.AddDays(-180).ToString("yyyy-MM-dd")
    $recentAnchorIso = $taipeiNowNav.AddDays(-45).ToString("yyyy-MM-dd")
    $navHistMap = @{}
    $purgedStaleCnt = 0
    if (Test-Path -LiteralPath $navHistPath) {
        try {
            $oldNavObj = Get-Content -LiteralPath $navHistPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($oldNavObj -and ($oldNavObj.version -ne "1.1" -and $oldNavObj.version -ne "1.2" -and $oldNavObj.version -ne "1.3")) {
                Write-Host "  - [欄位修正] 偵測到舊版 v1.0 etf_nav_history.json，將重新以正確 [市價, 淨值] 欄位覆寫更新..." -ForegroundColor Yellow
            } elseif ($oldNavObj -and $oldNavObj.items) {
                foreach ($prop in $oldNavObj.items.PSObject.Properties) {
                    $codeKey = ([string]$prop.Name).Trim().ToUpper()
                    $rowDict = @{}
                    foreach ($row in @($prop.Value)) {
                        if ($row -and $row.Count -ge 3) {
                            $dStr = [string]$row[0]
                            $pVal = if ($null -ne $row[1] -and [string]$row[1] -ne "") { [double]$row[1] } else { $null }
                            $nVal = if ($null -ne $row[2] -and [string]$row[2] -ne "") { [double]$row[2] } else { $null }
                            if ($dStr -match '^\d{4}-\d{2}-\d{2}$' -and $null -ne $nVal -and $nVal -gt 0) {
                                if ($dStr -ge $minValidNavIso) {
                                    $rowDict[$dStr] = @($dStr, $pVal, [Math]::Round($nVal, 4))
                                } else {
                                    $purgedStaleCnt++
                                }
                            }
                        }
                    }
                    if ($rowDict.Count -gt 0) { $navHistMap[$codeKey] = $rowDict }
                }
                if ($purgedStaleCnt -gt 0) {
                    Write-Host "  - [清理過期序列] 已移除 $purgedStaleCnt 筆早於 $minValidNavIso 的異常舊年份折溢價紀錄，對應標的將自動重抓最新 2026 序列。" -ForegroundColor Yellow
                }
            }
        } catch { Write-Host "  - [提示] 讀取既有 etf_nav_history.json 失敗，將重新建立：$($_.Exception.Message)" -ForegroundColor Yellow }
    }

    # (A) 將今日 TWSE all_etf.txt 最新收盤與淨值追加寫入每檔 ETF 序列
    $appendedToday = 0
    foreach ($ec in $insights.etfNav.Keys) {
        $rec = $insights.etfNav[$ec]
        $rawDate = ([string]$rec.date).Trim()
        $isoDate = ""
        if ($rawDate -match '^(\d{4})(\d{2})(\d{2})$') {
            $isoDate = "$($Matches[1])-$($Matches[2])-$($Matches[3])"
        } elseif ($rawDate -match '^\d{4}-\d{2}-\d{2}$') {
            $isoDate = $rawDate
        } else {
            $isoDate = $todayStr
        }
        $pNum = $null
        $tmpP = 0.0
        if ([double]::TryParse(([string]$rec.price -replace ',', ''), [ref]$tmpP) -and $tmpP -gt 0) { $pNum = [Math]::Round($tmpP, 2) }
        $nNum = $null
        $tmpN = 0.0
        if ([double]::TryParse(([string]$rec.estNav -replace ',', ''), [ref]$tmpN) -and $tmpN -gt 0) {
            $nNum = [Math]::Round($tmpN, 4)
        } elseif ([double]::TryParse(([string]$rec.prevNav -replace ',', ''), [ref]$tmpN) -and $tmpN -gt 0) {
            $nNum = [Math]::Round($tmpN, 4)
        }
        if ($isoDate -and $isoDate -ge $minValidNavIso -and $null -ne $nNum -and $nNum -gt 0) {
            if (-not $navHistMap.ContainsKey($ec)) { $navHistMap[$ec] = @{} }
            $navHistMap[$ec][$isoDate] = @($isoDate, $pNum, $nNum)
            $appendedToday++
        }
    }

    # (B) 自動歷史回補：依規模從大到小優先，慢速穩定（每檔間隔 ~1.8 秒）向 MoneyDJ 回補近 1 年逐日淨值，避免觸發限流
    $scaleRankMap = @{}
    if (Test-Path -LiteralPath $scaleDbPath) {
        try {
            $sDbRank = Get-Content -LiteralPath $scaleDbPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($sDbRank -and $sDbRank.months) {
                $mKeys = @($sDbRank.months.PSObject.Properties.Name | Sort-Object)
                if ($mKeys.Count -gt 0) {
                    $latestM = $sDbRank.months.($mKeys[$mKeys.Count - 1])
                    if ($latestM -and $latestM.items) {
                        foreach ($sp in $latestM.items.PSObject.Properties) {
                            $sv = 0.0
                            if ($sp.Value -is [System.Array] -and $sp.Value.Count -ge 1) { [void][double]::TryParse([string]$sp.Value[0], [ref]$sv) }
                            elseif ($sp.Value -and $sp.Value.scale) { [void][double]::TryParse([string]$sp.Value.scale, [ref]$sv) }
                            $scaleRankMap[([string]$sp.Name).Trim().ToUpper()] = $sv
                        }
                    }
                }
            }
        } catch {}
    }

    # 近期交易日缺口自癒偵測：統計近 30 日各日期出現於多少檔 ETF，凡有 >= 15 檔共同擁有的日期（不含今日）視為確認交易日，取最近 10 個交易日做比對
    $recent30Iso = $taipeiNowNav.AddDays(-30).ToString("yyyy-MM-dd")
    $dateFreqMap = @{}
    foreach ($ek in $navHistMap.Keys) {
        foreach ($dk in $navHistMap[$ek].Keys) {
            if ($dk -ge $recent30Iso -and $dk -lt $todayStr) {
                if (-not $dateFreqMap.ContainsKey($dk)) { $dateFreqMap[$dk] = 0 }
                $dateFreqMap[$dk]++
            }
        }
    }
    $commonRecentDays = @($dateFreqMap.Keys | Where-Object { $dateFreqMap[$_] -ge 15 } | Sort-Object)
    if ($commonRecentDays.Count -gt 10) {
        $commonRecentDays = $commonRecentDays[($commonRecentDays.Count - 10)..($commonRecentDays.Count - 1)]
    }
    $earliestCommonDay = if ($commonRecentDays.Count -gt 0) { $commonRecentDays[0] } else { "" }

    $candidateCodes = @()
    $gapHealCount = 0
    $allKnownCodes = @($insights.etfNav.Keys) + @($existingItems.Keys) + @($scaleRankMap.Keys) | Sort-Object -Unique
    foreach ($kc in $allKnownCodes) {
        if ($kc -match '^00[0-9]{2,4}[A-Z]{0,2}$') {
            $recentCnt = 0
            $hasGap = $false
            if ($navHistMap.ContainsKey($kc)) {
                $recentCnt = @($navHistMap[$kc].Keys | Where-Object { $_ -ge $recent180Iso }).Count
                if ($commonRecentDays.Count -gt 0 -and $recentCnt -ge 5) {
                    $firstDateOfEtf = @($navHistMap[$kc].Keys | Sort-Object)[0]
                    foreach ($cd in $commonRecentDays) {
                        if ($firstDateOfEtf -le $cd -and (-not $navHistMap[$kc].ContainsKey($cd))) {
                            $hasGap = $true
                            break
                        }
                    }
                }
            }
            if ($recentCnt -lt 15 -or $hasGap) {
                $candidateCodes += $kc
                if ($hasGap) { $gapHealCount++ }
            }
        }
    }
    if ($gapHealCount -gt 0) {
        Write-Host "  - [缺日自癒偵測] 發現 $gapHealCount 檔 ETF 缺少近期共同交易日（檢查範圍：$earliestCommonDay ～ $($commonRecentDays[$commonRecentDays.Count - 1])），已自動列入補洞名單。" -ForegroundColor Yellow
    }
    # 熱門大額 ETF 優先排在最前面（如 0050、0056、00878、00919、00929、0052 等）
    $candidateCodes = @($candidateCodes | Sort-Object -Property @{ Expression = { if ($scaleRankMap.ContainsKey($_)) { $scaleRankMap[$_] } else { 0.0 } }; Descending = $true }, @{ Expression = { $_ }; Ascending = $true })

    $dailyCap = if ($gapHealCount -gt 0) { 60 } else { 20 }
    $maxBackfill = if ($isNavBackfill) { $candidateCodes.Count } else { [Math]::Min($dailyCap, $candidateCodes.Count) }
    $backfilledOk = 0
    $mdjReferer = "https://www.moneydj.com/ETF/X/Basic/Basic0003.xdjhtm"
    if ($maxBackfill -gt 0) {
        Write-Host "  - [逐日折溢價回補] 依規模優先慢速回補 $maxBackfill / $($candidateCodes.Count) 檔 ETF 近 1 年逐日淨值（穩定防限流模式）..." -ForegroundColor Cyan
        for ($bi = 0; $bi -lt $maxBackfill; $bi++) {
            $bc = $candidateCodes[$bi]
            $gotAny = $false
            foreach ($sfx in @(".TW", ".TWO")) {
                if ($gotAny) { break }
                # 方法 1：MoneyDJ BCD 逐日序列（僅接受含近期有效交易日之序列，避免 0052/0056 等老牌 ETF 回傳 2012 年過期資料）
                try {
                    $bcdUrl = "https://www.moneydj.com/ETF/X/xdjbcd/Basic0003BCD.xdjbcd?etfid=$bc$sfx"
                    $bcdTxt = Get-Utf8WebHtml $bcdUrl $mdjReferer
                    if ($bcdTxt) {
                        $blocks = @($bcdTxt.Trim() -split '\s+' | Where-Object { $_ -ne '' })
                        if ($blocks.Count -ge 2) {
                            $dArr = $blocks[0].Split(',')
                            $nArr = $blocks[1].Split(',')
                            $pArr = if ($blocks.Count -ge 3) { $blocks[2].Split(',') } else { @() }
                            $len = [Math]::Min($dArr.Count, $nArr.Count)
                            $bcdRows = @()
                            $maxBcdIso = ""
                            for ($j = 0; $j -lt $len; $j++) {
                                $ds = $dArr[$j].Trim()
                                $iso = ""
                                if ($ds -match '^(\d{4})(\d{2})(\d{2})$') { $iso = "$($Matches[1])-$($Matches[2])-$($Matches[3])" }
                                elseif ($ds -match '^(\d{4})[\/\-](\d{2})[\/\-](\d{2})$') { $iso = "$($Matches[1])-$($Matches[2])-$($Matches[3])" }
                                $nv = 0.0
                                if ($iso -and $iso -ge $minValidNavIso -and [double]::TryParse($nArr[$j].Trim(), [ref]$nv) -and $nv -gt 0) {
                                    $pv = $null
                                    $tmpPv = 0.0
                                    if ($j -lt $pArr.Count -and [double]::TryParse($pArr[$j].Trim(), [ref]$tmpPv) -and $tmpPv -gt 0) {
                                        $pv = [Math]::Round($tmpPv, 2)
                                    }
                                    $bcdRows += ,@($iso, $pv, [Math]::Round($nv, 4))
                                    if ($iso -gt $maxBcdIso) { $maxBcdIso = $iso }
                                }
                            }
                            if ($bcdRows.Count -ge 5 -and $maxBcdIso -ge $recentAnchorIso) {
                                if (-not $navHistMap.ContainsKey($bc)) { $navHistMap[$bc] = @{} }
                                foreach ($br in $bcdRows) {
                                    $iso = $br[0]; $pv = $br[1]; $nv = $br[2]
                                    if ($navHistMap[$bc].ContainsKey($iso) -and $null -ne $navHistMap[$bc][$iso][1] -and $null -eq $pv) {
                                        $pv = $navHistMap[$bc][$iso][1]
                                    }
                                    $navHistMap[$bc][$iso] = @($iso, $pv, $nv)
                                }
                                $gotAny = $true
                            }
                        }
                    }
                } catch {}

                # 方法 2：若 BCD 未回傳或為過期舊年份資料，改抓 Basic0003.xdjhtm 折溢價 HTML 表格備援
                if (-not $gotAny) {
                    Start-Sleep -Milliseconds 600
                    try {
                        $hUrl = "https://www.moneydj.com/ETF/X/Basic/Basic0003.xdjhtm?etfid=$bc$sfx"
                        $hTxt = Get-Utf8WebHtml $hUrl $mdjReferer
                        if ($hTxt) {
                            $trMatches = [regex]::Matches($hTxt, '(?is)<tr[^>]*>\s*<td[^>]*>\s*(\d{4}[\/\-]\d{2}[\/\-]\d{2})\s*</td>\s*<td[^>]*>\s*([0-9\.,]+)\s*</td>\s*<td[^>]*>\s*([0-9\.,]+)\s*</td>')
                            $addedH = 0
                            foreach ($mRow in $trMatches) {
                                $isoH = $mRow.Groups[1].Value.Replace('/', '-')
                                if ($isoH -lt $minValidNavIso) { continue }
                                # MoneyDJ Basic0003.xdjhtm 欄位順序：第 1 欄日期、第 2 欄淨值(NAV)、第 3 欄市價(Price)
                                $nH = 0.0; $pH = 0.0
                                if ([double]::TryParse(($mRow.Groups[2].Value -replace ',', ''), [ref]$nH) -and [double]::TryParse(($mRow.Groups[3].Value -replace ',', ''), [ref]$pH) -and $nH -gt 0 -and $pH -gt 0) {
                                    if (-not $navHistMap.ContainsKey($bc)) { $navHistMap[$bc] = @{} }
                                    $navHistMap[$bc][$isoH] = @($isoH, [Math]::Round($pH, 2), [Math]::Round($nH, 4))
                                    $addedH++
                                }
                            }
                            if ($addedH -ge 2) { $gotAny = $true }
                        }
                    } catch {}
                }
            }
            if ($gotAny) { $backfilledOk++ }
            if ((($bi + 1) % 25) -eq 0 -or ($bi + 1) -eq $maxBackfill) {
                Write-Host "    ...進度 $($bi + 1) / $maxBackfill（已成功回補 $backfilledOk 檔）" -ForegroundColor DarkCyan
            }
            Start-Sleep -Milliseconds 1800
        }
    }

    # (C) 整理輸出：每檔過濾過期年份、依日期遞增排序並滾動保留最近 380 個交易日（約 1.5 年）
    $navItemsOut = [ordered]@{}
    foreach ($ek in ($navHistMap.Keys | Sort-Object)) {
        $sortedDates = @($navHistMap[$ek].Keys | Where-Object { $_ -ge $minValidNavIso } | Sort-Object)
        if ($sortedDates.Count -gt 380) {
            $sortedDates = $sortedDates[($sortedDates.Count - 380)..($sortedDates.Count - 1)]
        }
        $arrOut = @()
        foreach ($dk in $sortedDates) { $arrOut += ,$navHistMap[$ek][$dk] }
        if ($arrOut.Count -gt 0) { $navItemsOut[$ek] = $arrOut }
    }
    $navDbOut = [ordered]@{
        updatedAt = $todayStr
        version = "1.3"
        count = $navItemsOut.Count
        items = $navItemsOut
    }
    $navJsonStr = $navDbOut | ConvertTo-Json -Depth 6 -Compress
    [System.IO.File]::WriteAllText($navHistPath, $navJsonStr, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "  - 逐日折溢價歷史庫已更新：etf_nav_history.json（v1.3 含缺日自癒，共 $($navItemsOut.Count) 檔，今日追加 $appendedToday 檔，歷史回補/補洞 $backfilledOk 檔）" -ForegroundColor Green
} catch { Write-Host "  - [略過] 逐日折溢價歷史庫寫入異常：$($_.Exception.Message)" -ForegroundColor Yellow }

# 2. SITCA 最新月報（申購/買回/定期定額 ＋ 法定基金全名對照表）
$sitcaNameToCode = @{}
$normFundName = {
    param($s)
    $t = [string]$s
    $t = [regex]::Replace($t, '[\(（][^\)）]*[\)）]', '')
    $t = [regex]::Replace($t, '(證券投資信託基金|指數股票型基金|ETF基金|基金|\s+|　+)', '')
    return $t.Trim().ToUpper()
}
try {
    $tryYms = @((Get-Date).AddMonths(-1).ToString("yyyyMM"), (Get-Date).AddMonths(-2).ToString("yyyyMM"))
    $sitcaOk = 0
    foreach ($ymTry in $tryYms) {
        $sHtml = Get-Utf8WebHtml "https://www.sitca.org.tw/ROC/SITCA_ETF/etf_statement2.aspx?txtYM=$ymTry&txtR1=0"
        $trMatches = [regex]::Matches($sHtml, '(?is)<tr[^>]*>(.*?)</tr>')
        foreach ($tr in $trMatches) {
            $tdMatches = [regex]::Matches($tr.Groups[1].Value, '(?is)<t[dh][^>]*>(.*?)</t[dh]>')
            if ($tdMatches.Count -ge 24) {
                $cells = @()
                foreach ($td in $tdMatches) { $cells += [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($td.Groups[1].Value, '<[^>]+>', ''))).Trim() }
                $ec = $cells[2].ToUpper()
                if ($ec -match '^00[0-9]{2,4}[A-Z]{0,2}$') {
                    if ($cells[3]) {
                        $sitcaNameToCode[$cells[3].Trim()] = $ec
                        $nk = & $normFundName $cells[3]
                        if ($nk.Length -ge 3) { $sitcaNameToCode[$nk] = $ec }
                    }
                    $pNum = { param($s) $d = [regex]::Replace([string]$s, '[^0-9.-]', ''); if ($d) { [double]$d } else { 0.0 } }
                    $insights.sitcaFlow[$ec] = @{
                        mktSharePct = & $pNum $cells[10]
                        natHolders = [int64](& $pNum $cells[14])
                        corpHolders = [int64](& $pNum $cells[15])
                        buyAmt = [int64](& $pNum $cells[17])
                        sellAmt = [int64](& $pNum $cells[19])
                        dcaCount = [int64](& $pNum $cells[21])
                        dcaAccounts = [int64](& $pNum $cells[22])
                        dcaAmt = [int64](& $pNum $cells[23])
                    }
                    $sitcaOk++
                }
            }
        }
        if ($sitcaOk -gt 50) { $insights.sitcaYm = $ymTry; break }
    }
    Write-Host "  - SITCA 資金申贖與定期定額更新完成 ($sitcaOk 檔 / $($insights.sitcaYm))" -ForegroundColor Green
} catch { Write-Host "  - [略過] SITCA 資金流：$($_.Exception.Message)" -ForegroundColor Yellow }

# 3. TDCC 集保 15 級距（僅保留 ETF 代號並彙整為 6 大區間）
try {
    $tdccResp = Invoke-WebRequest -Uri "https://smart.tdcc.com.tw/opendata/getOD.ashx?id=1-5" -Headers $headers -TimeoutSec 35 -UseBasicParsing
    $tdccCsv = [string]$tdccResp.Content
    $lines = $tdccCsv -split '\r?\n'
    $tmpTdcc = @{}
    $tdccDt = ""
    foreach ($ln in $lines) {
        if (-not $ln -or $ln.StartsWith("資料日期")) { continue }
        $parts = $ln.Split(",")
        if ($parts.Count -lt 6) { continue }
        $ec = $parts[1].Trim().ToUpper()
        if ($ec -notmatch '^00[0-9]{2,4}[A-Z]{0,2}$') { continue }
        if (-not $tdccDt) { $tdccDt = $parts[0].Trim() }
        $lv = 0; $ppl = 0; $pct = 0.0
        [void][int]::TryParse($parts[2].Trim(), [ref]$lv)
        [void][int64]::TryParse($parts[3].Trim(), [ref]$ppl)
        [void][double]::TryParse($parts[5].Trim(), [ref]$pct)
        if (-not $tmpTdcc.ContainsKey($ec)) {
            $lvInit = @(); for ($li = 0; $li -lt 15; $li++) { $lvInit += @{ ppl = 0; pct = 0.0 } }
            $tmpTdcc[$ec] = @{ totalPpl=0; b0Ppl=0; b0Pct=0.0; b1Ppl=0; b1Pct=0.0; b2Ppl=0; b2Pct=0.0; b3Ppl=0; b3Pct=0.0; b4Ppl=0; b4Pct=0.0; b5Ppl=0; b5Pct=0.0; lv=$lvInit }
        }
        $rec = $tmpTdcc[$ec]
        if ($lv -ge 1 -and $lv -le 15) {
            $rec.lv[$lv - 1].ppl += $ppl
            $rec.lv[$lv - 1].pct += $pct
        }
        if ($lv -eq 17) { $rec.totalPpl = $ppl }
        elseif ($lv -eq 1) { $rec.b0Ppl += $ppl; $rec.b0Pct += $pct }
        elseif ($lv -eq 2) { $rec.b1Ppl += $ppl; $rec.b1Pct += $pct }
        elseif ($lv -ge 3 -and $lv -le 7) { $rec.b2Ppl += $ppl; $rec.b2Pct += $pct }
        elseif ($lv -ge 8 -and $lv -le 11) { $rec.b3Ppl += $ppl; $rec.b3Pct += $pct }
        elseif ($lv -ge 12 -and $lv -le 14) { $rec.b4Ppl += $ppl; $rec.b4Pct += $pct }
        elseif ($lv -eq 15) { $rec.b5Ppl += $ppl; $rec.b5Pct += $pct }
    }
    foreach ($k in $tmpTdcc.Keys) {
        $r = $tmpTdcc[$k]
        $lvOut = @()
        for ($li = 0; $li -lt 15; $li++) {
            $lvOut += ,@([int64]$r.lv[$li].ppl, [math]::Round($r.lv[$li].pct, 2))
        }
        $insights.tdcc[$k] = @{
            totalPpl = $r.totalPpl
            b0Ppl=$r.b0Ppl; b0Pct=[math]::Round($r.b0Pct,2)
            b1Ppl=$r.b1Ppl; b1Pct=[math]::Round($r.b1Pct,2)
            b2Ppl=$r.b2Ppl; b2Pct=[math]::Round($r.b2Pct,2)
            b3Ppl=$r.b3Ppl; b3Pct=[math]::Round($r.b3Pct,2)
            b4Ppl=$r.b4Ppl; b4Pct=[math]::Round($r.b4Pct,2)
            b5Ppl=$r.b5Ppl; b5Pct=[math]::Round($r.b5Pct,2)
            levels = $lvOut
        }
    }
    if ($tdccDt) { $insights.tdccDate = $tdccDt }
    Write-Host "  - TDCC 集保籌碼 15 級距更新完成 ($($tmpTdcc.Count) 檔 / $tdccDt)" -ForegroundColor Green
} catch { Write-Host "  - [略過] TDCC 集保：$($_.Exception.Message)" -ForegroundColor Yellow }

# 4. 三大法人最新交易日（TWSE T86 + TPEx OpenAPI）
try {
    $instiCnt = 0
    $pInt = { param($s) $d = [regex]::Replace([string]$s, '[^0-9.-]', ''); if ($d) { [double]$d } else { 0.0 } }
    $t86Raw = Get-Utf8WebHtml "https://www.twse.com.tw/rwd/zh/fund/T86?response=json&selectType=ALLBUT0999"
    $t86Obj = $t86Raw | ConvertFrom-Json
    if ($t86Obj -and $t86Obj.data) {
        if ($t86Obj.date) { $insights.instiDate = [string]$t86Obj.date }
        foreach ($row in $t86Obj.data) {
            $ec = ([string]$row[0]).Trim().ToUpper()
            if ($ec -match '^00[0-9]{2,4}[A-Z]{0,2}$') {
                $fSh = (& $pInt $row[4]) + (& $pInt $row[7])
                $tSh = & $pInt $row[10]
                $dSh = & $pInt $row[11]
                $totSh = & $pInt $row[18]
                $insights.insti[$ec] = @{
                    foreignLots = [math]::Round($fSh / 1000.0, 1)
                    trustLots = [math]::Round($tSh / 1000.0, 1)
                    dealerLots = [math]::Round($dSh / 1000.0, 1)
                    totalLots = [math]::Round($totSh / 1000.0, 1)
                }
                $instiCnt++
            }
        }
    }
    try {
        $tpInstiRaw = Get-Utf8WebHtml "https://www.tpex.org.tw/openapi/v1/tpex_3insti_daily_trading"
        $tpInstiList = $tpInstiRaw | ConvertFrom-Json
        foreach ($row in $tpInstiList) {
            $ec = ([string]$row.SecuritiesCompanyCode).Trim().ToUpper()
            if ($ec -match '^00[0-9]{2,4}[A-Z]{0,2}$') {
                $fSh = & $pInt $row.ForeignInvestorsIncludeMainlandAreaInvestorsNetBuyOrSell
                $tSh = & $pInt $row.SecuritiesInvestmentTrustCompaniesNetBuyOrSell
                $dSh = & $pInt $row.DealersNetBuyOrSell
                $totSh = & $pInt $row.TotalNetBuyOrSell
                $insights.insti[$ec] = @{
                    foreignLots = [math]::Round($fSh / 1000.0, 1)
                    trustLots = [math]::Round($tSh / 1000.0, 1)
                    dealerLots = [math]::Round($dSh / 1000.0, 1)
                    totalLots = [math]::Round($totSh / 1000.0, 1)
                }
                $instiCnt++
            }
        }
    } catch {}
    Write-Host "  - 三大法人買賣超更新完成 ($instiCnt 檔)" -ForegroundColor Green
} catch { Write-Host "  - [略過] 三大法人：$($_.Exception.Message)" -ForegroundColor Yellow }

# 5. 台股上市櫃官方產業分類對照表（TWSE + TPEx OpenAPI）
try {
    $indCodeMap = @{
        "01"="水泥工業"; "02"="食品工業"; "03"="塑膠工業"; "04"="紡織纖維"; "05"="電機機械";
        "06"="電器電纜"; "08"="玻璃陶瓷"; "09"="造紙工業"; "10"="鋼鐵工業"; "11"="橡膠工業";
        "12"="汽車工業"; "14"="建材營造"; "15"="航運業"; "16"="觀光餐旅"; "17"="金融保險";
        "18"="貿易百貨"; "19"="綜合企業"; "20"="其他產業"; "21"="化學工業"; "22"="生技醫療";
        "23"="油電燃氣"; "24"="半導體"; "25"="電腦及週邊"; "26"="光電業"; "27"="通信網路";
        "28"="電子零組件"; "29"="電子通路"; "30"="資訊服務"; "31"="其他電子"; "32"="文化創意";
        "33"="農業科技"; "34"="電子商務"; "35"="綠能環保"; "36"="數位雲端"; "37"="運動休閒"; "38"="居家生活"
    }
    $indCnt = 0
    foreach ($indUrl in @("https://openapi.twse.com.tw/v1/opendata/t187ap03_L", "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O")) {
        try {
            $rawInd = Get-Utf8WebHtml $indUrl
            $arrInd = $rawInd | ConvertFrom-Json
            foreach ($row in $arrInd) {
                $sc = ([string]($row."公司代號")).Trim().ToUpper()
                if (-not $sc) { $sc = ([string]($row.SecuritiesCompanyCode)).Trim().ToUpper() }
                $ic = ([string]($row."產業別")).Trim().PadLeft(2, '0')
                if ($sc -and $indCodeMap.ContainsKey($ic)) {
                    $stockIndustries[$sc] = $indCodeMap[$ic]
                    $indCnt++
                }
            }
        } catch {}
    }
    if ($indCnt -gt 0) { Write-Host "  - 台股官方產業分類更新完成 ($indCnt 檔)" -ForegroundColor Green }
} catch { Write-Host "  - [略過] 台股產業分類：$($_.Exception.Message)" -ForegroundColor Yellow }

# 6. SITCA 年度各項費用比率（總費用率 TER / 帳列費用 / 交易直接成本）
try {
    $feeUrl = "https://www.sitca.org.tw/ROC/Industry/IN2211.aspx?pid=IN2222_01"
    $feeHeaders = @{
        "User-Agent" = $headers["User-Agent"]
        "Accept-Language" = "zh-TW,zh;q=0.9,en;q=0.8"
        "Referer" = "https://www.sitca.org.tw/ROC/Industry/IN2002.aspx?PGMID=IN0202"
    }
    $feeResp = Invoke-WebRequest -Uri $feeUrl -Headers $feeHeaders -SessionVariable feeSess -TimeoutSec 20 -UseBasicParsing
    $feePageHtml = [string]$feeResp.Content
    $postUrl = $feeUrl
    $actM = [regex]::Match($feePageHtml, '(?is)<form[^>]*action="([^"]+)"')
    if ($actM.Success) {
        $actRaw = [System.Net.WebUtility]::HtmlDecode($actM.Groups[1].Value).Trim()
        if ($actRaw -match '^https?://') { $postUrl = $actRaw }
        elseif ($actRaw.StartsWith('/')) { $postUrl = "https://www.sitca.org.tw" + $actRaw }
        else { $postUrl = "https://www.sitca.org.tw/ROC/Industry/" + ($actRaw -replace '^\./', '') }
    }
    $hiddenFields = @{}
    foreach ($hm in [regex]::Matches($feePageHtml, '(?is)<input[^>]*type="hidden"[^>]*>')) {
        $nm = [regex]::Match($hm.Value, 'name="([^"]+)"', 'IgnoreCase')
        $vm = [regex]::Match($hm.Value, 'value="([^"]*)"', 'IgnoreCase')
        if ($nm.Success) {
            $hiddenFields[$nm.Groups[1].Value] = if ($vm.Success) { [System.Net.WebUtility]::HtmlDecode($vm.Groups[1].Value) } else { "" }
        }
    }
    $selectBlocks = [regex]::Matches($feePageHtml, '(?is)<select[^>]*name="([^"]+)"[^>]*>(.*?)</select>')
    $btnM = [regex]::Match($feePageHtml, '(?is)<input[^>]*type="submit"[^>]*name="([^"]*)"[^>]*value="([^"]*)"')
    $curYr = (Get-Date).Year
    $tryFeeYears = @(($curYr - 1), ($curYr - 2))
    $feeMatched = 0
    foreach ($fy in $tryFeeYears) {
        if ($hiddenFields.Count -eq 0) { break }
        $formBody = @{}
        foreach ($hk in $hiddenFields.Keys) { $formBody[$hk] = $hiddenFields[$hk] }
        foreach ($sb in $selectBlocks) {
            $sName = $sb.Groups[1].Value
            $sInner = $sb.Groups[2].Value
            $opts = [regex]::Matches($sInner, '(?is)<option[^>]*value="([^"]*)"[^>]*>(.*?)</option>')
            $chosen = $null
            foreach ($op in $opts) {
                $ov = [System.Net.WebUtility]::HtmlDecode($op.Groups[1].Value).Trim()
                $ot = [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($op.Groups[2].Value, '<[^>]+>', ''))).Trim()
                if ($ot -match ([string]$fy) -or $ov -eq [string]$fy) { $chosen = $ov; break }
                if ($ot -match '全年' -or $ot -match '所有公司' -or $ot -match '所有基金') { $chosen = $ov; break }
            }
            if ($null -eq $chosen -and $opts.Count -gt 0) { $chosen = [System.Net.WebUtility]::HtmlDecode($opts[0].Groups[1].Value).Trim() }
            if ($null -ne $chosen) { $formBody[$sName] = $chosen }
        }
        if ($btnM.Success) { $formBody[$btnM.Groups[1].Value] = [System.Net.WebUtility]::HtmlDecode($btnM.Groups[2].Value) }
        $postHeaders = @{
            "User-Agent" = $headers["User-Agent"]
            "Accept-Language" = "zh-TW,zh;q=0.9,en;q=0.8"
            "Referer" = $feeUrl
        }
        $postResp = Invoke-WebRequest -Uri $postUrl -Method Post -Body $formBody -Headers $postHeaders -WebSession $feeSess -TimeoutSec 25 -UseBasicParsing
        $postHtml = [string]$postResp.Content
        $trs = [regex]::Matches($postHtml, '(?is)<tr[^>]*>(.*?)</tr>')
        foreach ($tr in $trs) {
            $tds = [regex]::Matches($tr.Groups[1].Value, '(?is)<td[^>]*>(.*?)</td>')
            if ($tds.Count -lt 4) { continue }
            $cs = @()
            foreach ($td in $tds) { $cs += [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($td.Groups[1].Value, '<[^>]+>', ''))).Trim() }
            $matchedCode = ""
            foreach ($cVal in $cs) {
                if ($cVal -match '^(00[0-9]{2,4}[A-Z]{0,2})$') { $matchedCode = $Matches[1].ToUpper(); break }
            }
            if (-not $matchedCode) {
                foreach ($cVal in $cs) {
                    if ($cVal.Length -ge 4) {
                        if ($sitcaNameToCode.ContainsKey($cVal)) { $matchedCode = $sitcaNameToCode[$cVal]; break }
                        $nk = & $normFundName $cVal
                        if ($nk -and $sitcaNameToCode.ContainsKey($nk)) { $matchedCode = $sitcaNameToCode[$nk]; break }
                    }
                }
            }
            if (-not $matchedCode) { continue }
            $nums = @()
            foreach ($cVal in $cs) {
                $cleanN = $cVal.Replace('%','').Replace(',','').Trim()
                $nv = 0.0
                if ([double]::TryParse($cleanN, [ref]$nv) -and $nv -ge 0 -and $nv -lt 20) { $nums += $nv }
            }
            if ($nums.Count -ge 1) {
                $terVal = [math]::Round($nums[$nums.Count - 1], 2)
                if ($terVal -gt 0 -and $terVal -lt 15) {
                    $tradeVal = if ($nums.Count -ge 3) { [math]::Round($nums[0], 2) } else { $null }
                    $acctVal = if ($nums.Count -ge 3) { [math]::Round($nums[$nums.Count - 2], 2) } else { $null }
                    $insights.expenseRatio[$matchedCode] = @{
                        terPct = $terVal
                        tradeCostPct = $tradeVal
                        acctFeePct = $acctVal
                        year = [string]$fy
                    }
                    $feeMatched++
                }
            }
        }
        if ($feeMatched -ge 30) { $insights.expenseYear = [string]$fy; break }
    }
    if ($feeMatched -gt 0) {
        Write-Host "  - SITCA 年度總費用率更新完成 ($feeMatched 檔 / $($insights.expenseYear) 年)" -ForegroundColor Green
    } else {
        Write-Host "  - [提示] SITCA 總費用率本次未匹配到新增資料（保留既有快取 $($insights.expenseRatio.Count) 檔）" -ForegroundColor Yellow
    }
} catch { Write-Host "  - [略過] SITCA 總費用率：$($_.Exception.Message)（可改用網頁「貼上費用率」一鍵匯入並保留於 JSON）" -ForegroundColor Yellow }

# 7. MoneyDJ Basic0004 全市場 ETF 費用率抓取（實際總管理費用 ＋ 新掛牌表定經理費/保管費）
function Fetch-MoneyDjFee($ec) {
    $suffixes = @(".TW", ".TWO")
    foreach ($suf in $suffixes) {
        try {
            $u = "https://www.moneydj.com/ETF/X/Basic/Basic0004.xdjhtm?etfid=$ec$suf"
            $h = Get-Utf8WebHtml $u
            if (-not $h -or $h.Length -lt 400) { continue }

            $terVal = 0.0
            $nonMgmtVal = $null
            $mgmtVal = 0.0
            $custVal = 0.0

            # 1. 逐格解析 MoneyDJ Basic0004 Key-Value 表格（例：<th>總管理費用(%)</th><td>0.42 (含0.06非管理費用)</td>）
            $cellsAll = [regex]::Matches($h, '(?is)<t[dh][^>]*>(.*?)</t[dh]>')
            for ($ci = 0; $ci -lt ($cellsAll.Count - 1); $ci++) {
                $lbl = [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($cellsAll[$ci].Groups[1].Value, '<[^>]+>', ''))).Trim()
                if (-not $lbl -or $lbl.Length -gt 30) { continue }
                $valTxt = [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($cellsAll[$ci + 1].Groups[1].Value, '<[^>]+>', ''))).Trim()
                if ($lbl -match '總管理費|總費用率|總開支') {
                    $m1 = [regex]::Match($valTxt, '([0-9]+(?:\.[0-9]+)?)')
                    if ($m1.Success) {
                        $v = [double]$m1.Groups[1].Value
                        if ($v -gt 0 -and $v -lt 15) { $terVal = $v }
                    }
                    $mNon = [regex]::Match($valTxt, '含\s*([0-9]+(?:\.[0-9]+)?)\s*%?\s*非管理')
                    if ($mNon.Success) { $nonMgmtVal = [double]$mNon.Groups[1].Value }
                } elseif ($lbl -match '^(?:經理費|管理費)' -and $lbl -notmatch '總管理|非管理') {
                    $m2 = [regex]::Match($valTxt, '([0-9]+(?:\.[0-9]+)?)')
                    if ($m2.Success) {
                        $v = [double]$m2.Groups[1].Value
                        if ($v -gt 0 -and $v -lt 10) { $mgmtVal = $v }
                    }
                } elseif ($lbl -match '^保管費') {
                    $m3 = [regex]::Match($valTxt, '([0-9]+(?:\.[0-9]+)?)')
                    if ($m3.Success) {
                        $v = [double]$m3.Groups[1].Value
                        if ($v -gt 0 -and $v -lt 5) { $custVal = $v }
                    }
                }
            }

            # 2. 純文字備援解析（不強制數字後帶 %）
            if ($terVal -le 0 -and ($mgmtVal + $custVal) -le 0) {
                $plain = [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($h, '<[^>]+>', ' ')))
                $plain = [regex]::Replace($plain, '\s+', ' ')
                $mt = [regex]::Match($plain, '總管理費(?:用)?(?:\(%\))?\s*[:：]?\s*([0-9]+(?:\.[0-9]+)?)')
                if ($mt.Success) {
                    $v = [double]$mt.Groups[1].Value
                    if ($v -gt 0 -and $v -lt 15) { $terVal = $v }
                }
                $mn = [regex]::Match($plain, '含\s*([0-9]+(?:\.[0-9]+)?)\s*%?\s*非管理')
                if ($mn.Success) { $nonMgmtVal = [double]$mn.Groups[1].Value }
                $mm = [regex]::Match($plain, '經理費(?:\(%\))?\s*[:：]?\s*([0-9]+(?:\.[0-9]+)?)')
                if ($mm.Success) { $mgmtVal = [double]$mm.Groups[1].Value }
                $mc = [regex]::Match($plain, '保管費(?:\(%\))?\s*[:：]?\s*([0-9]+(?:\.[0-9]+)?)')
                if ($mc.Success) { $custVal = [double]$mc.Groups[1].Value }
            }

            if ($terVal -gt 0) {
                $acctVal = if ($null -ne $nonMgmtVal) { [math]::Round([math]::Max(0, $terVal - $nonMgmtVal), 2) } elseif (($mgmtVal + $custVal) -gt 0) { [math]::Round($mgmtVal + $custVal, 2) } else { $null }
                return @{
                    terPct = [math]::Round($terVal, 2)
                    acctFeePct = $acctVal
                    tradeCostPct = if ($null -ne $nonMgmtVal) { [math]::Round($nonMgmtVal, 2) } else { $null }
                    mgmtPct = if ($mgmtVal -gt 0) { [math]::Round($mgmtVal, 3) } else { $null }
                    custPct = if ($custVal -gt 0) { [math]::Round($custVal, 3) } else { $null }
                    year = "MoneyDJ"
                    isEstimated = $false
                    source = "MoneyDJ"
                }
            }
            $sumFee = [math]::Round($mgmtVal + $custVal, 2)
            if ($sumFee -gt 0 -and $sumFee -lt 10) {
                return @{
                    terPct = $sumFee
                    acctFeePct = $sumFee
                    tradeCostPct = $null
                    mgmtPct = [math]::Round($mgmtVal, 3)
                    custPct = [math]::Round($custVal, 3)
                    year = "表定"
                    isEstimated = $true
                    source = "MoneyDJ(表定)"
                }
            }
        } catch {}
    }
    return $null
}

$runFeeCodes = @()
if ($isFeeOnly) {
    $runFeeCodes = $feeTargetCodes
    if ($runFeeCodes.Count -eq 0 -and $existingItems.Count -gt 0) {
        $runFeeCodes = @($existingItems.Keys | Sort-Object -Unique)
    }
} elseif (-not $isYieldOnly -and $targetCodes.Count -gt 0 -and $targetCodes.Count -le 30) {
    $runFeeCodes = @($targetCodes | Where-Object { -not $insights.expenseRatio.ContainsKey($_) })
}

if ($runFeeCodes.Count -gt 0) {
    Write-Host ""
    Write-Host "[費用率] 開始從 MoneyDJ 抓取 $($runFeeCodes.Count) 檔 ETF 年度總費用率與表定經保費..." -ForegroundColor Cyan
    $mdjFeeOk = 0; $mdjEstOk = 0; $fi = 0
    foreach ($fc in $runFeeCodes) {
        $fi++
        $fRes = Fetch-MoneyDjFee $fc
        if ($fRes) {
            $insights.expenseRatio[$fc] = $fRes
            if ($fRes.isEstimated) { $mdjEstOk++ } else { $mdjFeeOk++ }
            if ($fi % 20 -eq 0 -or $fi -eq $runFeeCodes.Count) {
                Write-Host "  進度 [$fi/$($runFeeCodes.Count)] 已更新 實際TER $mdjFeeOk 檔 ＋ 表定經保費 $mdjEstOk 檔" -ForegroundColor Green
            }
        }
        Start-Sleep -Milliseconds 120
    }
    Write-Host "  - MoneyDJ 費用率更新完成：實際年度 TER $mdjFeeOk 檔 ＋ 新股表定經保費 $mdjEstOk 檔（總收錄 $($insights.expenseRatio.Count) 檔）" -ForegroundColor Green
}

$insights.updatedAt = $todayStr

$finalDb = @{
    updatedAt = $todayStr
    version = "1.5"
    stockYieldsUpdatedAt = $todayStr
    stockYields = $stockYields
    stockYtdUpdatedAt = $todayStr
    stockYtdTotalRet = $stockYtdTotalRet
    stockIndustries = $stockIndustries
    stockCloses = $stockCloses
    stockNames = $stockNames
    insights = $insights
    items = $existingItems
}
$jsonStr = $finalDb | ConvertTo-Json -Depth 8 -Compress
[System.IO.File]::WriteAllText($outDbPath, $jsonStr, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "================================================================" -ForegroundColor Green
Write-Host "  完成！本次抓取 $okCount 檔 ETF，共收錄 $($existingItems.Count) 檔成分股、$($stockYields.Count) 檔殖利率、$($stockYtdTotalRet.Count) 檔當年度含息報酬" -ForegroundColor Green
Write-Host "  檔案已儲存：$outDbPath" -ForegroundColor Cyan
Write-Host "  (推上 GitHub Pages 或回網頁點「載入本機成分股庫」即可檢視！)" -ForegroundColor Yellow
Write-Host "================================================================" -ForegroundColor Green