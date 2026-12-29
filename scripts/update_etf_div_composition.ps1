# ============================================================================
# update_etf_div_composition.ps1 — FlowSystem 全市場 ETF 配息組成自動同步腳本 (v2.0)
# 資料來源：臺灣證券交易所 ETF e添富「收益分配重大消息」官方公告 (SSR HTML)
#           (https://www.twse.com.tw/zh/ETFortune/announcementList?type=distribution)
# 擷取欄位：除息交易日 (exDate)、每單位配發金額 (amt) 與官方預估收益分配組成占比：
#           - p54c   : 股利所得占比 (%)
#           - pEq    : 收益平準金占比 (%)
#           - pCap   : 已實現資本利得占比 (%)
#           - pOther : 利息所得 + 其他所得占比 (%)
# 產出檔案：etf_div_composition_db.json（供 SYS_08 水庫模組自動對齊與 54C 實證統計）
# 執行方式：
#   pwsh -NoProfile -File .\scripts\update_etf_div_composition.ps1
#   pwsh -NoProfile -File .\scripts\update_etf_div_composition.ps1 -FilterCodes "00878,0056"
#   pwsh -NoProfile -File .\scripts\update_etf_div_composition.ps1 -SinceDate "2023-10-01" -ForceRefresh
# ============================================================================

param(
    [string]$OutputPath   = "etf_div_composition_db.json",
    [string]$SinceDate    = "2023-10-01",
    [int]$MaxPages        = 280,
    [int]$MaxDetails      = 1500,
    [string]$FilterCodes  = "",
    [switch]$ForceRefresh
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

try {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 -bor [System.Net.SecurityProtocolType]::Tls13
} catch {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
}

$BaseUrl     = "https://www.twse.com.tw"
$ListReferer = "https://www.twse.com.tw/zh/ETFortune/announcementList?type=distribution"
$EtfCodeRe   = [regex]'^00[0-9A-Z]{2,6}$'

# 建立可重複使用之 HttpClient（支援自動解壓縮與連線池，比 Invoke-WebRequest 快且穩）
$handler = [System.Net.Http.HttpClientHandler]::new()
$handler.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
$httpClient = [System.Net.Http.HttpClient]::new($handler)
$httpClient.Timeout = [TimeSpan]::FromSeconds(25)
$httpClient.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36")
$httpClient.DefaultRequestHeaders.Accept.ParseAdd("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
$httpClient.DefaultRequestHeaders.AcceptLanguage.ParseAdd("zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7")

function Get-HttpText {
    param(
        [string]$Url,
        [string]$Referer = $ListReferer,
        [int]$Retries = 2
    )
    for ($attempt = 0; $attempt -le $Retries; $attempt++) {
        try {
            $req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Get, $Url)
            if ($Referer) { $req.Headers.Referrer = [Uri]$Referer }
            $resp = $httpClient.SendAsync($req).GetAwaiter().GetResult()
            if ($resp.IsSuccessStatusCode) {
                $bytes = $resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
                $resp.Dispose()
                $req.Dispose()
                return [System.Text.Encoding]::UTF8.GetString($bytes)
            }
            $code = [int]$resp.StatusCode
            $resp.Dispose()
            $req.Dispose()
            if ($code -eq 404) { return $null }
        } catch {
            if ($attempt -eq $Retries) {
                Write-Host "   [WARN] GET 失敗 ($Url): $($_.Exception.Message)"
                return $null
            }
        }
        Start-Sleep -Milliseconds (350 * ($attempt + 1))
    }
    return $null
}

function ConvertTo-IsoDate {
    param([string]$Raw)
    if ([string]::IsNullOrWhiteSpace($Raw)) { return "" }
    $s = $Raw.Trim()

    # YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
    if ($s -match '^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$') {
        return "{0:D4}-{1:D2}-{2:D2}" -f [int]$Matches[1], [int]$Matches[2], [int]$Matches[3]
    }
    # YYYYMMDD
    if ($s -match '^(\d{4})(\d{2})(\d{2})$') {
        $y = [int]$Matches[1]
        if ($y -ge 1990 -and $y -le 2099) {
            return "{0:D4}-{1:D2}-{2:D2}" -f $y, [int]$Matches[2], [int]$Matches[3]
        }
    }
    # 民國 7 碼 1151117
    if ($s -match '^(\d{3})(\d{2})(\d{2})$') {
        $ry = [int]$Matches[1]
        if ($ry -ge 80 -and $ry -le 200) {
            return "{0:D4}-{1:D2}-{2:D2}" -f ($ry + 1911), [int]$Matches[2], [int]$Matches[3]
        }
    }
    # 民國分隔 114/08/18 或 114年08月18日
    if ($s -match '^(\d{2,3})\s*[年\/\-\.]\s*(\d{1,2})\s*[月\/\-\.]\s*(\d{1,2})\s*日?$') {
        $ry = [int]$Matches[1]
        if ($ry -ge 80 -and $ry -le 200) {
            return "{0:D4}-{1:D2}-{2:D2}" -f ($ry + 1911), [int]$Matches[2], [int]$Matches[3]
        }
    }
    return ""
}

function Get-QuarterNote {
    param([string]$IsoDate)
    if ($IsoDate -match '^(\d{4})-(\d{2})-') {
        $yr = [int]$Matches[1]
        $mo = [int]$Matches[2]
        $q  = [int][Math]::Ceiling($mo / 3.0)
        return "$yr Q$q"
    }
    return ""
}

function ConvertTo-CleanPlainText {
    param([string]$Html)
    if ([string]::IsNullOrEmpty($Html)) { return "" }
    $t = [regex]::Replace($Html, '<script[^>]*>.*?</script>', ' ', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Singleline)
    $t = [regex]::Replace($t, '<style[^>]*>.*?</style>', ' ', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Singleline)
    $t = [regex]::Replace($t, '<[^>]+>', ' ')
    $t = [System.Net.WebUtility]::HtmlDecode($t)
    $t = [regex]::Replace($t, '\s+', ' ').Trim()
    return $t
}

function Test-IsStage2Title {
    param([string]$Title)
    if ([string]::IsNullOrWhiteSpace($Title)) { return $false }
    # 排除無配息組成占比之公告（不分配、調整發放日、第一階段預估）
    if ($Title -match '不予分配|不分配|調整.{0,6}發放日|變更.{0,6}發放日|預估收益分配') {
        if ($Title -notmatch '更正|組成占比|實際') { return $false }
    }
    if ($Title -match '收益分配評價結果' -and $Title -notmatch '實際|更正|組成占比') {
        return $false
    }
    # 納入第二階段實際配發與更正組成占比公告
    if ($Title -match '實際配發|實際收益分配|實際分配|收益分配實際|決定做成日|評價每受益權單位|組成占比|更正|收益分配公告|配發金額|分配金額') {
        return $true
    }
    return $false
}

function Parse-PercentageByPatterns {
    param(
        [string]$Text,
        [string[]]$Patterns
    )
    foreach ($pat in $Patterns) {
        $m = [regex]::Match($Text, $pat)
        if ($m.Success) {
            $v = 0.0
            if ([double]::TryParse($m.Groups[1].Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$v)) {
                if ($v -ge 0.0 -and $v -le 100.0) {
                    return [Math]::Round($v, 2)
                }
            }
        }
    }
    return $null
}

function Parse-TwseAnnouncementDetail {
    param(
        [string]$RawHtml,
        [string]$FallbackCode = "",
        [string]$AnnDate = ""
    )
    if ([string]::IsNullOrWhiteSpace($RawHtml)) { return $null }
    $clean = ConvertTo-CleanPlainText -Html $RawHtml

    # 1. 證券代號
    $code = $FallbackCode.Trim().ToUpper()
    if (-not $EtfCodeRe.IsMatch($code)) {
        $mc = [regex]::Match($clean, '(?:證券代號|基金代號|代號)\s*[:：]?\s*(00[0-9A-Z]{2,6})')
        if ($mc.Success) { $code = $mc.Groups[1].Value.ToUpper() }
    }
    if (-not $EtfCodeRe.IsMatch($code)) { return $null }

    # 2. 除息交易日
    $mex = [regex]::Match($clean, '除息交易日\s*[:：]\s*([0-9]{2,4}\s*[\/\-\.年]\s*[0-9]{1,2}\s*[\/\-\.月]\s*[0-9]{1,2}\s*日?)')
    $exDate = if ($mex.Success) { ConvertTo-IsoDate -Raw $mex.Groups[1].Value } else { "" }
    if (-not $exDate) { return $null }

    # 3. 每受益權單位配發金額
    $amt = $null
    $mAmt1 = [regex]::Match($clean, '每受益權單位(?:實際)?(?:配發金額|將發放|將配發|發放|配發)[^0-9]{0,24}(?:新[臺台]幣)?\s*(\d+(?:\.\d+)?)\s*元')
    if ($mAmt1.Success) {
        $tmp = 0.0
        if ([double]::TryParse($mAmt1.Groups[1].Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp) -and $tmp -gt 0) {
            $amt = [Math]::Round($tmp, 6)
        }
    }
    if ($null -eq $amt) {
        $mAmt2 = [regex]::Match($clean, '每(?:1,?000|壹仟)個受益權單位分配現金收益[^0-9]{0,16}(?:新[臺台]幣)?\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*元')
        if ($mAmt2.Success) {
            $tmp = 0.0
            $rawNum = $mAmt2.Groups[1].Value -replace ',', ''
            if ([double]::TryParse($rawNum, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp) -and $tmp -gt 0) {
                $amt = [Math]::Round($tmp / 1000.0, 6)
            }
        }
    }
    if ($null -eq $amt -or $amt -le 0) { return $null }

    # 4. 擷取 5 項官方預估收益分配組成占比（縮小至「預估收益分配組成占比」段落以防誤抓條文數字）
    $compText = $clean
    $mSec = [regex]::Match($clean, '預估收益分配組成占比.{0,900}')
    if ($mSec.Success) { $compText = $mSec.Value }

    $p54c = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '股利(?:或盈餘|\(盈餘\))?所得(?:\([^)]{0,24}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '(?:股利或盈餘所得|國內股利所得|股利所得|54C)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%'
    )
    $pInt = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '(?:海外|境外)?利息所得(?:\([^)]{0,24}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '(?:利息所得|海外利息所得|境外利息)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%'
    )
    $pEq = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '收益(?:分配)?平準金(?:\([^)]{0,24}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '(?:收益平準金|收益分配平準金)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%'
    )
    $pCap = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '(?:已實現)?資本利得(?:\([^)]{0,30}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '(?:已實現資本利得|資本損益平準金|國內財產交易所得|財產交易所得)[^0-9%]{0,40}(\d+(?:\.\d+)?)\s*%'
    )
    $pOtherRaw = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '其他所得(?:\([^)]{0,24}\))?占比\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%'
    )

    # 必須至少擷取到一項官方占比且總和合理（排除無占比之第一階段預估公告）
    $hasAny = ($null -ne $p54c) -or ($null -ne $pInt) -or ($null -ne $pEq) -or ($null -ne $pCap) -or ($null -ne $pOtherRaw)
    if (-not $hasAny) { return $null }

    $v54c  = if ($null -ne $p54c)      { $p54c }      else { 0.0 }
    $vInt  = if ($null -ne $pInt)      { $pInt }      else { 0.0 }
    $vEq   = if ($null -ne $pEq)       { $pEq }       else { 0.0 }
    $vCap  = if ($null -ne $pCap)      { $pCap }      else { 0.0 }
    $vOthR = if ($null -ne $pOtherRaw) { $pOtherRaw } else { 0.0 }
    $vOth  = [Math]::Round($vInt + $vOthR, 2)

    $sumPct = $v54c + $vEq + $vCap + $vOth
    if ($sumPct -lt 85.0 -or $sumPct -gt 105.0) { return $null }

    return [ordered]@{
        code    = $code
        exDate  = $exDate
        amt     = $amt
        p54c    = [Math]::Round($v54c, 2)
        pEq     = [Math]::Round($vEq, 2)
        pCap    = [Math]::Round($vCap, 2)
        pOther  = $vOth
        note    = Get-QuarterNote -IsoDate $exDate
        annDate = $AnnDate
        source  = "TWSE_ETFORTUNE"
    }
}

# ============================================================================
# 1. 讀取既有 etf_div_composition_db.json（保留既有歷史資料，進行增量合併）
# ============================================================================
$dbItems = @{}
if (Test-Path -LiteralPath $OutputPath) {
    try {
        $rawExisting = Get-Content -LiteralPath $OutputPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($rawExisting -and $rawExisting.items) {
            foreach ($prop in $rawExisting.items.PSObject.Properties) {
                $c = $prop.Name.Trim().ToUpper()
                if (-not $EtfCodeRe.IsMatch($c)) { continue }
                $rowMap = @{}
                foreach ($r in $prop.Value) {
                    if ($r -and $r.exDate) {
                        $ex = ConvertTo-IsoDate -Raw ([string]$r.exDate)
                        if (-not $ex) { continue }
                        $entry = [ordered]@{
                            exDate = $ex
                            amt    = [Math]::Round([double]$r.amt, 6)
                            p54c   = [Math]::Round([double]$r.p54c, 2)
                            pEq    = [Math]::Round([double]$r.pEq, 2)
                            pCap   = [Math]::Round([double]$r.pCap, 2)
                            pOther = [Math]::Round([double]$r.pOther, 2)
                            note   = if ($r.note) { [string]$r.note } else { Get-QuarterNote -IsoDate $ex }
                        }
                        if ($r.PSObject.Properties['annDate'] -and $r.annDate) { $entry['annDate'] = [string]$r.annDate }
                        if ($r.PSObject.Properties['source']  -and $r.source)  { $entry['source']  = [string]$r.source  }
                        $rowMap[$ex] = $entry
                    }
                }
                if ($rowMap.Count -gt 0) { $dbItems[$c] = $rowMap }
            }
        }
        Write-Host "[INFO] 已載入既有基準庫：$($dbItems.Count) 檔 ETF"
    } catch {
        Write-Host "[WARN] 既有 $OutputPath 解析失敗，將重新建立：$($_.Exception.Message)"
    }
}

# 檢查是否已經同步過此官方公告（僅跳過已標記 source=TWSE_ETFORTUNE 的項目，舊手動種子會自動覆寫升級）
function Test-AlreadySyncedOfficial {
    param(
        [string]$Code,
        [string]$AnnDate
    )
    if ($ForceRefresh) { return $false }
    if (-not $dbItems.ContainsKey($Code) -or [string]::IsNullOrEmpty($AnnDate)) { return $false }
    try {
        $annDt = [DateTime]::ParseExact($AnnDate, "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
    } catch { return $false }

    foreach ($entry in $dbItems[$Code].Values) {
        if ($entry['source'] -ne 'TWSE_ETFORTUNE') { continue }
        # 若同一天公告已收錄，直接跳過
        if ($entry['annDate'] -eq $AnnDate) { return $true }
        # 若該公告落在既有官方除息日前 20 天內且已有較新或同日之官方紀錄，則跳過
        try {
            $exDt = [DateTime]::ParseExact([string]$entry['exDate'], "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
            $diffDays = ($exDt - $annDt).TotalDays
            if ($diffDays -ge -3 -and $diffDays -le 20) {
                if ($entry['annDate'] -and ($entry['annDate'] -ge $AnnDate)) {
                    return $true
                }
            }
        } catch {}
    }
    return $false
}

# 解析選用 FilterCodes
$filterSet = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
if (-not [string]::IsNullOrWhiteSpace($FilterCodes)) {
    foreach ($part in ($FilterCodes -split '[,;\s]+')) {
        $c = $part.Trim().ToUpper()
        if ($EtfCodeRe.IsMatch($c)) { [void]$filterSet.Add($c) }
    }
    Write-Host "[INFO] 啟用標的篩選模式：$($filterSet -join ', ')"
}

# ============================================================================
# 2. 掃描證交所 ETF e添富「收益分配」公告清單 (SSR HTML)
# ============================================================================
Write-Host "-> 開始掃描證交所 ETF e添富收益分配公告 (SinceDate=$SinceDate, MaxPages=$MaxPages, MaxDetails=$MaxDetails)..."

$candidates = [System.Collections.Generic.List[object]]::new()
$seenUrls   = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$linkRe     = [regex]::new('href=["'']([^"'']*ETFortune/announcement\?[^"'']+)["''][^>]*>(.*?)</a>', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Singleline)

$offset = 0
$pagesScanned = 0
$reachedCutoff = $false

for ($page = 0; $page -lt $MaxPages; $page++) {
    $listUrl = "$BaseUrl/zh/ETFortune/announcementList?max=10&offset=$offset&type=distribution"
    $rawList = Get-HttpText -Url $listUrl -Referer $ListReferer
    if ([string]::IsNullOrWhiteSpace($rawList)) {
        Write-Host "   [WARN] 第 $($page + 1) 頁 (offset=$offset) 抓取失敗，停止翻頁。"
        break
    }

    $matches = $linkRe.Matches($rawList)
    if ($matches.Count -eq 0) {
        Write-Host "   [INFO] 第 $($page + 1) 頁 (offset=$offset) 無更多公告連結，翻頁結束。"
        break
    }

    $pagesScanned++
    $pageUnique = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    $pageOldestDate = ""
    $pageNewestDate = ""

    foreach ($m in $matches) {
        $href  = [System.Net.WebUtility]::HtmlDecode($m.Groups[1].Value).Trim()
        $title = ConvertTo-CleanPlainText -Html $m.Groups[2].Value
        $fullUrl = if ($href -match '^https?://') { $href } else { "$BaseUrl$href" }
        [void]$pageUnique.Add($fullUrl)

        if (-not $seenUrls.Add($fullUrl)) { continue }

        # 解析 query string (fund, date, seq)
        $fund = ""
        $annDate = ""
        $seq = 0
        if ($fullUrl -match '[?&]fund=([^&]+)') { $fund = ([Uri]::UnescapeDataString($Matches[1])).Trim().ToUpper() }
        if ($fullUrl -match '[?&]date=([^&]+)') { $annDate = ConvertTo-IsoDate -Raw ([Uri]::UnescapeDataString($Matches[1])) }
        if ($fullUrl -match '[?&]seq=(\d+)')    { $seq = [int]$Matches[1] }

        if ($annDate) {
            if (-not $pageOldestDate -or $annDate -lt $pageOldestDate) { $pageOldestDate = $annDate }
            if (-not $pageNewestDate -or $annDate -gt $pageNewestDate) { $pageNewestDate = $annDate }
        }

        if ($fund -and (-not $EtfCodeRe.IsMatch($fund))) { continue }
        if ($filterSet.Count -gt 0 -and $fund -and (-not $filterSet.Contains($fund))) { continue }
        if ($annDate -and $annDate -lt $SinceDate) { continue }
        if (-not (Test-IsStage2Title -Title $title)) { continue }
        if ($fund -and $annDate -and (Test-AlreadySyncedOfficial -Code $fund -AnnDate $annDate)) { continue }

        $candidates.Add([pscustomobject]@{
            Url     = $fullUrl
            Fund    = $fund
            AnnDate = $annDate
            Seq     = $seq
            Title   = $title
        })
    }

    if (($pagesScanned % 25) -eq 0 -or $pagesScanned -eq 1) {
        Write-Host ("   [PAGE {0,3}] offset={1,-4} 日期={2}..{3} 累計待抓候選={4}" -f $pagesScanned, $offset, $pageOldestDate, $pageNewestDate, $candidates.Count)
    }

    if ($pageOldestDate -and $pageOldestDate -lt $SinceDate) {
        $reachedCutoff = $true
        Write-Host "   [INFO] 已達回溯截止日 $SinceDate（本頁最舊公告 $pageOldestDate），停止翻頁。"
        break
    }

    $step = [Math]::Max(1, $pageUnique.Count)
    $offset += $step
    Start-Sleep -Milliseconds 120
}

Write-Host "[INFO] 公告清單掃描完成：共掃描 $pagesScanned 頁，篩出 $($candidates.Count) 筆待解析之實際配發／更正公告。"

# ============================================================================
# 3. 逐筆抓取公告內文並解析官方配息組成占比
#    依 annDate 由舊到新排序（同日依 seq 由小到大），確保「更正組成占比」自動覆蓋舊公告
# ============================================================================
$orderedCandidates = $candidates | Sort-Object -Property @{Expression = { $_.AnnDate }; Ascending = $true }, @{Expression = { $_.Seq }; Ascending = $true }
if ($orderedCandidates.Count -gt $MaxDetails) {
    # 若超過單次上限，優先取最新之 MaxDetails 筆（舊紀錄下次執行會增量接續）
    $orderedCandidates = $orderedCandidates | Select-Object -Last $MaxDetails
    Write-Host "[INFO] 待抓筆數超過上限 $MaxDetails，本次優先解析最新 $MaxDetails 筆。"
}

$fetchedCount = 0
$parsedCount  = 0
$updatedCount = 0

foreach ($cand in $orderedCandidates) {
    $fetchedCount++
    $detailHtml = Get-HttpText -Url $cand.Url -Referer $ListReferer
    if ($detailHtml) {
        $rec = Parse-TwseAnnouncementDetail -RawHtml $detailHtml -FallbackCode $cand.Fund -AnnDate $cand.AnnDate
        if ($rec) {
            $parsedCount++
            $code = $rec['code']
            $ex   = $rec['exDate']
            if ($filterSet.Count -gt 0 -and (-not $filterSet.Contains($code))) { continue }

            if (-not $dbItems.ContainsKey($code)) {
                $dbItems[$code] = @{}
            }

            $existing = $dbItems[$code][$ex]
            $shouldWrite = $true
            if ($existing -and $existing['source'] -eq 'official_notice_actual') {
                # 已核對投信正式「收益分配通知書」實際結算版，永久保護不被期前預估公告覆寫
                $shouldWrite = $false
            } elseif ($existing -and $existing['source'] -eq 'TWSE_ETFORTUNE' -and $existing['annDate'] -and $rec['annDate']) {
                # 僅允許同日或較新之公告覆寫（支援更正公告）
                if ($rec['annDate'] -lt $existing['annDate']) {
                    $shouldWrite = $false
                }
            }

            if ($shouldWrite) {
                $dbItems[$code][$ex] = [ordered]@{
                    exDate  = $ex
                    amt     = $rec['amt']
                    p54c    = $rec['p54c']
                    pEq     = $rec['pEq']
                    pCap    = $rec['pCap']
                    pOther  = $rec['pOther']
                    note    = $rec['note']
                    annDate = $rec['annDate']
                    source  = $rec['source']
                }
                $updatedCount++
            }
        }
    }

    if (($fetchedCount % 50) -eq 0 -or $fetchedCount -eq $orderedCandidates.Count) {
        Write-Host ("   [DETAIL {0}/{1}] 成功解析占比={2}，寫入/更新={3}" -f $fetchedCount, $orderedCandidates.Count, $parsedCount, $updatedCount)
    }
    Start-Sleep -Milliseconds 130
}

# ============================================================================
# 4. 整理排序並輸出 etf_div_composition_db.json
# ============================================================================
$sortedItems = [ordered]@{}
$totalRecords = 0

foreach ($code in ($dbItems.Keys | Sort-Object)) {
    $rows = @($dbItems[$code].Values | Sort-Object -Property @{Expression = { $_['exDate'] }; Ascending = $true })
    if ($rows.Count -gt 0) {
        $sortedItems[$code] = $rows
        $totalRecords += $rows.Count
    }
}

$twNow = [System.DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString("yyyy-MM-dd")
$payload = [ordered]@{
    format       = "ETF_DIV_COMPOSITION_DB_V1"
    updatedAt    = $twNow
    source       = "臺灣證券交易所 ETF e添富收益分配重大消息官方公告 (TWSE ETFortune)"
    count        = $sortedItems.Count
    totalRecords = $totalRecords
    items        = $sortedItems
}

$jsonText = $payload | ConvertTo-Json -Depth 10
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText((Join-Path (Get-Location) $OutputPath), $jsonText, $utf8NoBom)

$httpClient.Dispose()
$handler.Dispose()

Write-Host ""
Write-Host "[OK] 已更新 $OutputPath ：共 $($sortedItems.Count) 檔 ETF、累計 $totalRecords 筆官方配息組成（本次新增/更新 $updatedCount 筆）"
foreach ($watch in @("00878", "00919", "0056", "00713", "00929", "0050")) {
    if ($sortedItems.Contains($watch)) {
        $wRows = $sortedItems[$watch]
        $firstEx = $wRows[0]['exDate']
        $lastEx  = $wRows[$wRows.Count - 1]['exDate']
        Write-Host ("   -> {0}: {1,2} 期 ({2} ~ {3})" -f $watch, $wRows.Count, $firstEx, $lastEx)
    }
}
