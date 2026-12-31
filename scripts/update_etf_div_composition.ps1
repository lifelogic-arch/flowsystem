# ============================================================================
# update_etf_div_composition.ps1 — FlowSystem 全市場 ETF 配息組成自動同步腳本 (v3.0)
# 資料來源（雙市場官方公告）：
#   1. 臺灣證券交易所 ETF e添富「收益分配重大消息」官方公告 (SSR HTML — 上市 ETF)
#      https://www.twse.com.tw/zh/ETFortune/announcementList?type=distribution
#   2. 證券櫃檯買賣中心 ETF 訊息中心「收益分配重大訊息」官方 API (JSON — 上櫃／債券／主動債 ETF)
#      https://info.tpex.org.tw/api/etfMaInfo & https://info.tpex.org.tw/api/etfMaInfoDetail
# 擷取欄位：除息交易日 (exDate)、發放日 (payDate)、每單位配發金額 (amt) 與官方預估收益分配組成占比：
#           - p54c   : 股利所得占比 (%)
#           - pEq    : 收益平準金占比 (%)
#           - pCap   : 已實現資本利得占比 (%)（含掩護性買權賣出選擇權權利金占比）
#           - pOther : 利息所得 + 其他所得占比 (%)
# 防呆規則：每期組成加總須落在 95%～105%、禁止全 0 假值、保留歷史與正式通知書實際結算版、支援來源快速熔斷
# 產出檔案：etf_div_composition_db.json（供 SYS_05 / SYS_07 / SYS_08 自動對齊與 54C 實證統計）
# 執行方式：
#   pwsh -NoProfile -File .\scripts\update_etf_div_composition.ps1
#   pwsh -NoProfile -File .\scripts\update_etf_div_composition.ps1 -FilterCodes "00878,0056,00937B"
#   pwsh -NoProfile -File .\scripts\update_etf_div_composition.ps1 -SinceDate "2023-10-01" -ForceRefresh
# ============================================================================

param(
    [string]$OutputPath   = "etf_div_composition_db.json",
    [string]$SinceDate    = "2023-10-01",
    [int]$MaxPages        = 420,
    [int]$MaxDetails      = 4500,
    [string]$FilterCodes  = "",
    [switch]$ForceRefresh
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

try { Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue } catch {}
try {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 -bor [System.Net.SecurityProtocolType]::Tls13
} catch {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
}

$TwseBaseUrl     = "https://www.twse.com.tw"
$TwseListReferer = "https://www.twse.com.tw/zh/ETFortune/announcementList?type=distribution"
$TpexApiList     = "https://info.tpex.org.tw/api/etfMaInfo"
$TpexApiDetail   = "https://info.tpex.org.tw/api/etfMaInfoDetail"
$TpexOrigin      = "https://info.tpex.org.tw"
$TpexReferer     = "https://info.tpex.org.tw/ETF/zh/announcement-list.html"
$EtfCodeRe       = [regex]'^00[0-9A-Z]{2,6}$'

# 快速熔斷器（單一來源連續連線異常/逾時達上限立即熔斷，避免卡死 GitHub Actions）
$script:twseConsecErr = 0
$script:twseTripped   = $false
$script:tpexConsecErr = 0
$script:tpexTripped   = $false
$script:ERR_TRIP_LIMIT = 10

# 建立可重複使用之 HttpClient（支援自動解壓縮與連線池，比 Invoke-WebRequest 快且穩）
$handler = [System.Net.Http.HttpClientHandler]::new()
$handler.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
$httpClient = [System.Net.Http.HttpClient]::new($handler)
$httpClient.Timeout = [TimeSpan]::FromSeconds(18)
$httpClient.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36")
$httpClient.DefaultRequestHeaders.Accept.ParseAdd("text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8")
$httpClient.DefaultRequestHeaders.AcceptLanguage.ParseAdd("zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7")

function Get-HttpText {
    param(
        [string]$Url,
        [string]$Referer = $TwseListReferer,
        [int]$Retries = 2,
        [string]$Circuit = "TWSE",
        [switch]$IgnoreCircuit
    )
    if ($Circuit -eq "TWSE" -and $script:twseTripped) { return $null }
    if ($Circuit -eq "TPEX" -and $script:tpexTripped) { return $null }

    for ($attempt = 0; $attempt -le $Retries; $attempt++) {
        try {
            $req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Get, $Url)
            if ($Referer) { $req.Headers.Referrer = [Uri]$Referer }
            $resp = $httpClient.SendAsync($req).GetAwaiter().GetResult()
            if ($resp.IsSuccessStatusCode) {
                $bytes = $resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
                $resp.Dispose()
                $req.Dispose()
                if ($Circuit -eq "TWSE") { $script:twseConsecErr = 0 }
                elseif ($Circuit -eq "TPEX") { $script:tpexConsecErr = 0 }
                return [System.Text.Encoding]::UTF8.GetString($bytes)
            }
            $code = [int]$resp.StatusCode
            $resp.Dispose()
            $req.Dispose()
            if ($code -eq 404) {
                if ($Circuit -eq "TWSE") { $script:twseConsecErr = 0 }
                elseif ($Circuit -eq "TPEX") { $script:tpexConsecErr = 0 }
                return $null
            }
        } catch {
            if ($attempt -eq $Retries) {
                Write-Host "   [WARN] GET 失敗 ($Url): $($_.Exception.Message)"
            }
        }
        Start-Sleep -Milliseconds (300 * ($attempt + 1))
    }

    if ($Circuit -eq "TWSE" -and (-not $IgnoreCircuit)) {
        $script:twseConsecErr++
        if ($script:twseConsecErr -ge $script:ERR_TRIP_LIMIT) {
            $script:twseTripped = $true
            Write-Host "   [熔斷] TWSE ETF e添富連續異常達 $($script:twseConsecErr) 次，中止 TWSE 剩餘請求（保留已抓與舊資料）。" -ForegroundColor Yellow
        }
    } elseif ($Circuit -eq "TPEX" -and (-not $IgnoreCircuit)) {
        $script:tpexConsecErr++
        if ($script:tpexConsecErr -ge $script:ERR_TRIP_LIMIT) {
            $script:tpexTripped = $true
            Write-Host "   [熔斷] TPEx ETF 訊息中心連續異常達 $($script:tpexConsecErr) 次，中止 TPEx 剩餘請求（保留已抓與舊資料）。" -ForegroundColor Yellow
        }
    }
    return $null
}

function Post-FormText {
    param(
        [string]$Url,
        [string]$FormBody,
        [string]$Origin = $TpexOrigin,
        [string]$Referer = $TpexReferer,
        [int]$Retries = 2
    )
    if ($script:tpexTripped) { return $null }

    for ($attempt = 0; $attempt -le $Retries; $attempt++) {
        try {
            $req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Post, $Url)
            if ($Referer) { $req.Headers.Referrer = [Uri]$Referer }
            if ($Origin)  { [void]$req.Headers.TryAddWithoutValidation("Origin", $Origin) }
            $req.Content = [System.Net.Http.StringContent]::new($FormBody, [System.Text.Encoding]::UTF8, "application/x-www-form-urlencoded")
            $resp = $httpClient.SendAsync($req).GetAwaiter().GetResult()
            if ($resp.IsSuccessStatusCode) {
                $bytes = $resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
                $resp.Dispose()
                $req.Dispose()
                $script:tpexConsecErr = 0
                return [System.Text.Encoding]::UTF8.GetString($bytes)
            }
            $code = [int]$resp.StatusCode
            $resp.Dispose()
            $req.Dispose()
            if ($code -eq 404) {
                $script:tpexConsecErr = 0
                return $null
            }
        } catch {
            if ($attempt -eq $Retries) {
                Write-Host "   [WARN] POST 失敗 ($Url): $($_.Exception.Message)"
            }
        }
        Start-Sleep -Milliseconds (300 * ($attempt + 1))
    }

    $script:tpexConsecErr++
    if ($script:tpexConsecErr -ge $script:ERR_TRIP_LIMIT) {
        $script:tpexTripped = $true
        Write-Host "   [熔斷] TPEx ETF 訊息中心連續異常達 $($script:tpexConsecErr) 次，中止 TPEx 剩餘請求（保留已抓與舊資料）。" -ForegroundColor Yellow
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
    # 移除 MOPS 換行折字造成之空白（例：「實際 配發金額」、「實際配 發金額」、「評 價每受益權單位」）
    $compact = [regex]::Replace($Title, '\s+', '')
    # 排除無配息組成占比之公告（不分配、調整發放日、款項匯付時程、第一階段預估）
    if ($compact -match '不予分配|不分配|調整.{0,6}發放日|變更.{0,6}發放日|款項匯付|匯付時程|預估收益分配') {
        if ($compact -notmatch '更正|組成[占佔]比|實際') { return $false }
    }
    if ($compact -match '收益分配評價結果' -and $compact -notmatch '實際|更正|組成[占佔]比|配發金額') {
        return $false
    }
    # 納入第二階段實際配發與更正組成占比公告
    if ($compact -match '實際配發|實際收益分配|實際分配|收益分配實際|決定做成日|評價每受益權單位|組成[占佔]比|更正|收益分配公告|配發金額|分配金額') {
        return $true
    }
    # 納入標題因基金全名＋警語過長而截斷尾字之收益分配公告（如 00989B，已排除不分配／第一階段評價結果／異動通知）
    if ($compact -match '^公告.+ETF.+基金' -and $compact -notmatch '評價結果|預估|不分配|不予分配|終止|合併|修正|修訂|異動|調整|變更|匯付|暫停|恢復|清算') {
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

# 防呆驗證：檢查單筆配息組成紀錄是否合法（比例總和 95%～105%、禁止全 0 假值、每單位金額 > 0）
function Test-ValidDivCompRecord {
    param($Rec)
    if ($null -eq $Rec) { return $false }
    $amt = [double]$Rec['amt']
    if ([double]::IsNaN($amt) -or $amt -le 0.0) { return $false }
    $vals = @([double]$Rec['p54c'], [double]$Rec['pEq'], [double]$Rec['pCap'], [double]$Rec['pOther'])
    $sum = 0.0
    foreach ($v in $vals) {
        if ([double]::IsNaN($v) -or $v -lt 0.0 -or $v -gt 100.01) { return $false }
        $sum += $v
    }
    if ($sum -lt 95.0 -or $sum -gt 105.0) { return $false }
    return $true
}

function Parse-AnnouncementDetail {
    param(
        [string]$RawContent,
        [string]$FallbackCode = "",
        [string]$AnnDate = "",
        [string]$SourceTag = "TWSE_ETFORTUNE"
    )
    if ([string]::IsNullOrWhiteSpace($RawContent)) { return $null }
    $clean = ConvertTo-CleanPlainText -Html $RawContent

    # 1. 證券代號
    $code = $FallbackCode.Trim().ToUpper()
    if (-not $EtfCodeRe.IsMatch($code)) {
        $mc = [regex]::Match($clean, '(?:證券代號|基金代號|代號)\s*[:：]?\s*(00[0-9A-Z]{2,6})')
        if ($mc.Success) { $code = $mc.Groups[1].Value.ToUpper() }
    }
    if (-not $EtfCodeRe.IsMatch($code)) { return $null }

    # 2. 除息交易日與發放日
    $mex = [regex]::Match($clean, '除息交易日\s*[:：]\s*([0-9]{2,4}\s*[\/\-\.年]\s*[0-9]{1,2}\s*[\/\-\.月]\s*[0-9]{1,2}\s*日?)')
    $exDate = if ($mex.Success) { ConvertTo-IsoDate -Raw $mex.Groups[1].Value } else { "" }
    if (-not $exDate) { return $null }

    $mpay = [regex]::Match($clean, '收益分配發放日\s*[:：]\s*([0-9]{2,4}\s*[\/\-\.年]\s*[0-9]{1,2}\s*[\/\-\.月]\s*[0-9]{1,2}\s*日?)')
    $payDate = if ($mpay.Success) { ConvertTo-IsoDate -Raw $mpay.Groups[1].Value } else { "" }

    # 3. 每受益權單位配發金額（支援「新臺幣 X 元」、無「元」純數字如「配發金額:0.121」、及「每1,000個受益權單位」換算）
    $amt = $null
    $mAmtDirect = [regex]::Match($clean, '每受益權單位(?:實際)?(?:配發金額|將發放|將配發|發放|配發)\s*(?:為)?\s*[:：]?\s*(?:新[臺台]幣)?\s*(\d+(?:\.\d+)?)\s*(?:元整|元|(?=\s|$|[。，；,;\(（]))')
    if ($mAmtDirect.Success) {
        $tmp = 0.0
        if ([double]::TryParse($mAmtDirect.Groups[1].Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp) -and $tmp -gt 0 -and $tmp -lt 500) {
            $amt = [Math]::Round($tmp, 6)
        }
    }
    if ($null -eq $amt) {
        $mAmt1 = [regex]::Match($clean, '每受益權單位(?:實際)?(?:配發金額|將發放|將配發|發放|配發)[^0-9]{0,24}(?:新[臺台]幣)?\s*(\d+(?:\.\d+)?)\s*元')
        if ($mAmt1.Success) {
            $tmp = 0.0
            if ([double]::TryParse($mAmt1.Groups[1].Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp) -and $tmp -gt 0 -and $tmp -lt 500) {
                $amt = [Math]::Round($tmp, 6)
            }
        }
    }
    if ($null -eq $amt) {
        $mAmt2 = [regex]::Match($clean, '每(?:1,?000|壹仟)個受益權單位(?:分配|配發)?現金收益[^0-9]{0,16}(?:新[臺台]幣)?\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*元')
        if ($mAmt2.Success) {
            $tmp = 0.0
            $rawNum = $mAmt2.Groups[1].Value -replace ',', ''
            if ([double]::TryParse($rawNum, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp) -and $tmp -gt 0) {
                $amt = [Math]::Round($tmp / 1000.0, 6)
            }
        }
    }
    if ($null -eq $amt -or $amt -le 0) { return $null }

    # 4. 強制鎖定「預估收益分配組成占比」段落（避免未揭露組成之舊公告誤抓「8.分配收益標準」條文內數字）
    $mSec = [regex]::Match($clean, '(?:預估)?(?:收益分配組成|股息)[占佔]比.{0,1200}')
    if (-not $mSec.Success) { return $null }
    $compText = $mSec.Value

    # 修復部分投信人工申報將數字 0 誤植為英文字母 o/O 之筆誤（例：00984A/009805 之 1oo.oo%、oo.oo%）
    $compText = [regex]::Replace($compText, '(?<![A-Za-z])([0-9oO]+(?:\.[0-9oO]+)?)\s*%', {
        param($m)
        ($m.Groups[1].Value -replace '[oO]', '0') + '%'
    })

    $p54c = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '股利(?:或盈餘|[\(（]盈餘[\)）])?所得(?:\s*[\(（][^\)）]{0,24}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '(?:股利或盈餘所得|國內股利所得|股利所得|54C)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%'
    )
    $pInt = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '(?:海外|境外)?利息所得(?:\s*[\(（][^\)）]{0,24}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '(?:利息所得|海外利息所得|境外利息)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%'
    )
    $pEq = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '收益(?:分配)?平準金(?:\s*[\(（][^\)）]{0,24}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '(?:收益平準金|收益分配平準金)[^0-9%]{0,36}(\d+(?:\.\d+)?)\s*%'
    )
    # 已實現資本利得：同時擷取一般已實現資本利得＋掩護性買權「賣出選擇權權利金」分項並加總
    $pCapBase = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '(?:已實現)?資本利得(?:\s*[\(（][^\)）]{0,30}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '(?:已實現資本利得|資本損益平準金|國內財產交易所得|財產交易所得)[^0-9%]{0,40}(\d+(?:\.\d+)?)\s*%'
    )
    $pCapOpt = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '已實現資本利得\s*[-－—]\s*賣出選擇權權利金(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '賣出選擇權權利金(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',
        '選擇權權利金(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%'
    )
    $pOtherRaw = Parse-PercentageByPatterns -Text $compText -Patterns @(
        '其他所得(?:\s*[\(（][^\)）]{0,24}[\)）])?(?:[占佔]比)+\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%'
    )

    $hasAny = ($null -ne $p54c) -or ($null -ne $pInt) -or ($null -ne $pEq) -or ($null -ne $pCapBase) -or ($null -ne $pCapOpt) -or ($null -ne $pOtherRaw)
    if (-not $hasAny) { return $null }

    $v54c    = if ($null -ne $p54c)     { $p54c }     else { 0.0 }
    $vInt    = if ($null -ne $pInt)     { $pInt }     else { 0.0 }
    $vEq     = if ($null -ne $pEq)      { $pEq }      else { 0.0 }
    $vCapB   = if ($null -ne $pCapBase) { $pCapBase } else { 0.0 }
    $vCapO   = if ($null -ne $pCapOpt)  { $pCapOpt }  else { 0.0 }
    $vCap    = [Math]::Round($vCapB + $vCapO, 2)
    $vOthR   = if ($null -ne $pOtherRaw){ $pOtherRaw } else { 0.0 }
    $vOth    = [Math]::Round($vInt + $vOthR, 2)

    $rec = [ordered]@{
        code    = $code
        exDate  = $exDate
        amt     = $amt
        p54c    = [Math]::Round($v54c, 2)
        pEq     = [Math]::Round($vEq, 2)
        pCap    = $vCap
        pOther  = $vOth
        note    = Get-QuarterNote -IsoDate $exDate
        annDate = $AnnDate
        source  = $SourceTag
    }
    if ($vCapO -gt 0.0) { $rec['optPremiumPct'] = [Math]::Round($vCapO, 2) }
    if ($payDate) { $rec['payDate'] = $payDate }

    # 嚴格防呆驗證（95%～105%、禁止全 0 假紀錄）
    if (-not (Test-ValidDivCompRecord -Rec $rec)) { return $null }
    return $rec
}

# ============================================================================
# 1. 讀取既有 etf_div_composition_db.json（無損保留歷史，自動稽核清理舊壞資料）
# ============================================================================
$dbItems = @{}
$cleanedBadExisting = 0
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
                        if ($r.PSObject.Properties['payDate'] -and $r.payDate) { $entry['payDate'] = [string]$r.payDate }
                        if ($r.PSObject.Properties['annDate'] -and $r.annDate) { $entry['annDate'] = [string]$r.annDate }
                        if ($r.PSObject.Properties['source']  -and $r.source)  { $entry['source']  = [string]$r.source  }
                        if ($r.PSObject.Properties['optPremiumPct'] -and $null -ne $r.optPremiumPct -and [double]$r.optPremiumPct -gt 0) {
                            $entry['optPremiumPct'] = [Math]::Round([double]$r.optPremiumPct, 2)
                        }

                        # 正式通知書實際結算版永久保護；一般官方預估公告若加總異常則標記清理以利本次重抓修復
                        if ($entry['source'] -ne 'official_notice_actual' -and (-not (Test-ValidDivCompRecord -Rec $entry))) {
                            $badSum = [Math]::Round($entry['p54c'] + $entry['pEq'] + $entry['pCap'] + $entry['pOther'], 2)
                            Write-Host ("   [清理異常舊資料] {0} {1} (加總={2}%, amt={3}, src={4})，將重新抓取驗證。" -f $c, $ex, $badSum, $entry['amt'], $entry['source']) -ForegroundColor Yellow
                            $cleanedBadExisting++
                            continue
                        }
                        $rowMap[$ex] = $entry
                    }
                }
                if ($rowMap.Count -gt 0) { $dbItems[$c] = $rowMap }
            }
        }
        Write-Host "[INFO] 已載入既有基準庫：$($dbItems.Count) 檔 ETF（已自動清理 $cleanedBadExisting 筆異常舊紀錄待重抓）"
    } catch {
        Write-Host "[WARN] 既有 $OutputPath 解析失敗，將重新建立：$($_.Exception.Message)"
    }
}

# 檢查是否已經同步過此官方公告（支援 TWSE_ETFORTUNE 與 TPEX_ETFINFO；舊手動種子會自動升級）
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
        $src = [string]$entry['source']
        if ($src -ne 'TWSE_ETFORTUNE' -and $src -ne 'TPEX_ETFINFO' -and $src -ne 'official_notice_actual') { continue }
        if ($entry['annDate'] -eq $AnnDate) { return $true }
        try {
            $exDt = [DateTime]::ParseExact([string]$entry['exDate'], "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
            $diffDays = ($exDt - $annDt).TotalDays
            if ($diffDays -ge -3 -and $diffDays -le 20) {
                if ($src -eq 'official_notice_actual') { return $true }
                if ($entry['annDate'] -and ($entry['annDate'] -ge $AnnDate)) {
                    return $true
                }
            }
        } catch {}
    }
    return $false
}

function Merge-ParsedRecord {
    param($Rec)
    if ($null -eq $Rec) { return $false }
    $code = $Rec['code']
    $ex   = $Rec['exDate']
    if ($filterSet.Count -gt 0 -and (-not $filterSet.Contains($code))) { return $false }
    if (-not (Test-ValidDivCompRecord -Rec $Rec)) { return $false }

    if (-not $dbItems.ContainsKey($code)) {
        $dbItems[$code] = @{}
    }

    $existing = $dbItems[$code][$ex]
    $shouldWrite = $true
    if ($existing -and $existing['source'] -eq 'official_notice_actual') {
        # 已核對投信正式「收益分配通知書」實際結算版，永久保護不被期前預估公告覆寫
        $shouldWrite = $false
    } elseif ($existing -and ($existing['source'] -eq 'TWSE_ETFORTUNE' -or $existing['source'] -eq 'TPEX_ETFINFO') -and $existing['annDate'] -and $Rec['annDate']) {
        # 僅允許同日或較新之公告覆寫（支援更正公告）
        if ($Rec['annDate'] -lt $existing['annDate']) {
            $shouldWrite = $false
        }
    }

    if ($shouldWrite) {
        $entryOut = [ordered]@{
            exDate  = $ex
            amt     = $Rec['amt']
            p54c    = $Rec['p54c']
            pEq     = $Rec['pEq']
            pCap    = $Rec['pCap']
            pOther  = $Rec['pOther']
            note    = $Rec['note']
            annDate = $Rec['annDate']
            source  = $Rec['source']
        }
        if ($Rec.Contains('optPremiumPct') -and [double]$Rec['optPremiumPct'] -gt 0) {
            $entryOut['optPremiumPct'] = [Math]::Round([double]$Rec['optPremiumPct'], 2)
        } elseif ($existing -and $existing.Contains('optPremiumPct') -and [double]$existing['optPremiumPct'] -gt 0 -and (-not $ForceRefresh)) {
            $entryOut['optPremiumPct'] = [Math]::Round([double]$existing['optPremiumPct'], 2)
        }
        if ($Rec.Contains('payDate') -and $Rec['payDate']) {
            $entryOut['payDate'] = $Rec['payDate']
        } elseif ($existing -and $existing.Contains('payDate') -and $existing['payDate']) {
            $entryOut['payDate'] = $existing['payDate']
        }
        $dbItems[$code][$ex] = $entryOut
        return $true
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
# 2A. 掃描證交所 ETF e添富「收益分配」公告清單 (上市 ETF — SSR HTML)
# ============================================================================
Write-Host "-> [1/2] 掃描證交所 ETF e添富收益分配公告 (SinceDate=$SinceDate, MaxPages=$MaxPages)..."

$twseCandidates = [System.Collections.Generic.List[object]]::new()
$twseStage1List = [System.Collections.Generic.List[object]]::new()
$seenTwseUrls   = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$linkRe         = [regex]::new('href=["'']([^"'']*ETFortune/announcement\?[^"'']+)["''][^>]*>(.*?)</a>', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Singleline)

$offset = 0
$pagesScanned = 0

for ($page = 0; $page -lt $MaxPages; $page++) {
    if ($script:twseTripped) { break }
    $listUrl = "$TwseBaseUrl/zh/ETFortune/announcementList?max=10&offset=$offset&type=distribution"
    $rawList = Get-HttpText -Url $listUrl -Referer $TwseListReferer -Circuit "TWSE"
    if ([string]::IsNullOrWhiteSpace($rawList)) {
        Write-Host "   [WARN] 第 $($page + 1) 頁 (offset=$offset) 抓取失敗，停止 TWSE 翻頁。"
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
        $fullUrl = if ($href -match '^https?://') { $href } else { "$TwseBaseUrl$href" }
        [void]$pageUnique.Add($fullUrl)

        if (-not $seenTwseUrls.Add($fullUrl)) { continue }

        $company = ""
        $fund = ""
        $annDate = ""
        $seq = 0
        if ($fullUrl -match '[?&]company=([^&]+)') { $company = ([Uri]::UnescapeDataString($Matches[1])).Trim().ToUpper() }
        if ($fullUrl -match '[?&]fund=([^&]+)')    { $fund = ([Uri]::UnescapeDataString($Matches[1])).Trim().ToUpper() }
        if ($fullUrl -match '[?&]date=([^&]+)')    { $annDate = ConvertTo-IsoDate -Raw ([Uri]::UnescapeDataString($Matches[1])) }
        if ($fullUrl -match '[?&]seq=(\d+)')       { $seq = [int]$Matches[1] }

        if ($annDate) {
            if (-not $pageOldestDate -or $annDate -lt $pageOldestDate) { $pageOldestDate = $annDate }
            if (-not $pageNewestDate -or $annDate -gt $pageNewestDate) { $pageNewestDate = $annDate }
        }

        if ($fund -and (-not $EtfCodeRe.IsMatch($fund))) { continue }
        if ($filterSet.Count -gt 0 -and $fund -and (-not $filterSet.Contains($fund))) { continue }
        if ($annDate -and $annDate -lt $SinceDate) { continue }
        if (-not (Test-IsStage2Title -Title $title)) {
            # 記錄第一階段「收益分配評價結果」以利後續補漏（部分熱門日 TWSE 列表會漏列第二階段連結，可由第一階段「現金收益公布日期」直查補齊）
            $compactT = [regex]::Replace($title, '\s+', '')
            if ($company -and $fund -and $annDate -and ($compactT -match '收益分配評價結果|預估收益分配') -and ($compactT -notmatch '不予分配|不分配')) {
                $twseStage1List.Add([pscustomobject]@{
                    Company = $company
                    Fund    = $fund
                    AnnDate = $annDate
                    Url     = $fullUrl
                })
            }
            continue
        }
        if ($fund -and $annDate -and (Test-AlreadySyncedOfficial -Code $fund -AnnDate $annDate)) { continue }

        $twseCandidates.Add([pscustomobject]@{
            Market  = "TWSE"
            Url     = $fullUrl
            Params  = ""
            Fund    = $fund
            AnnDate = $annDate
            Seq     = $seq
            Title   = $title
        })
    }

    if (($pagesScanned % 40) -eq 0 -or $pagesScanned -eq 1) {
        Write-Host ("   [TWSE PAGE {0,3}] offset={1,-4} 日期={2}..{3} 累計待抓候選={4}" -f $pagesScanned, $offset, $pageOldestDate, $pageNewestDate, $twseCandidates.Count)
    }

    if ($pageOldestDate -and $pageOldestDate -lt $SinceDate) {
        Write-Host "   [INFO] TWSE 已達回溯截止日 $SinceDate（本頁最舊公告 $pageOldestDate），停止翻頁。"
        break
    }

    $step = [Math]::Max(1, $pageUnique.Count)
    $offset += $step
    Start-Sleep -Milliseconds 100
}

Write-Host "[INFO] TWSE 公告清單掃描完成：共掃描 $pagesScanned 頁，篩出 $($twseCandidates.Count) 筆待解析公告。"

# ============================================================================
# 2B. 掃描櫃買中心 ETF 訊息中心「收益分配」公告清單 (上櫃／債券／主動債 ETF — JSON API)
# ============================================================================
Write-Host "-> [2/2] 掃描櫃買中心 ETF 訊息中心收益分配公告 (SinceDate=$SinceDate)..."

$tpexCandidates = [System.Collections.Generic.List[object]]::new()
$seenTpexParams = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

$tpexListRaw = Post-FormText -Url $TpexApiList -FormBody "type=distribution"
if (-not [string]::IsNullOrWhiteSpace($tpexListRaw)) {
    try {
        $tpexArr = $tpexListRaw | ConvertFrom-Json
        $tpexTotal = if ($tpexArr) { $tpexArr.Count } else { 0 }
        foreach ($row in $tpexArr) {
            $pStr = ([string]$row.params).Trim()
            if (-not $pStr -or (-not $seenTpexParams.Add($pStr))) { continue }
            $title = ConvertTo-CleanPlainText -Html ([string]$row.subject)

            $fund = ""
            $annDate = ConvertTo-IsoDate -Raw ([string]$row.date)
            $seq = 0
            if ($pStr -match '(?:^|&)fund=([^&]+)') { $fund = ([Uri]::UnescapeDataString($Matches[1])).Trim().ToUpper() }
            if (-not $annDate -and $pStr -match '(?:^|&)date=([^&]+)') { $annDate = ConvertTo-IsoDate -Raw ([Uri]::UnescapeDataString($Matches[1])) }
            if ($pStr -match '(?:^|&)seq=(\d+)')    { $seq = [int]$Matches[1] }

            if ($fund -and (-not $EtfCodeRe.IsMatch($fund))) { continue }
            if ($filterSet.Count -gt 0 -and $fund -and (-not $filterSet.Contains($fund))) { continue }
            if ($annDate -and $annDate -lt $SinceDate) { continue }
            if (-not (Test-IsStage2Title -Title $title)) { continue }
            if ($fund -and $annDate -and (Test-AlreadySyncedOfficial -Code $fund -AnnDate $annDate)) { continue }

            $tpexCandidates.Add([pscustomobject]@{
                Market  = "TPEX"
                Url     = $TpexApiDetail
                Params  = $pStr
                Fund    = $fund
                AnnDate = $annDate
                Seq     = $seq
                Title   = $title
            })
        }
        Write-Host "[INFO] TPEx 公告清單掃描完成：API 總計 $tpexTotal 筆，篩出 $($tpexCandidates.Count) 筆待解析公告。"
    } catch {
        Write-Host "   [WARN] TPEx 公告清單 JSON 解析失敗：$($_.Exception.Message)" -ForegroundColor Yellow
    }
} else {
    Write-Host "   [WARN] 無法取得 TPEx 公告清單，略過 TPEx 同步。" -ForegroundColor Yellow
}

# ============================================================================
# 3. 逐筆抓取公告內文並解析官方配息組成占比
#    依 annDate 由舊到新排序（同日依 seq 由小到大），確保「更正組成占比」自動覆蓋舊公告
# ============================================================================
$allCandidates = [System.Collections.Generic.List[object]]::new()
foreach ($c in $twseCandidates) { $allCandidates.Add($c) }
foreach ($c in $tpexCandidates) { $allCandidates.Add($c) }

$orderedCandidates = @($allCandidates | Sort-Object -Property @{Expression = { $_.AnnDate }; Ascending = $true }, @{Expression = { $_.Seq }; Ascending = $true })
if ($orderedCandidates.Count -gt $MaxDetails) {
    $orderedCandidates = @($orderedCandidates | Select-Object -Last $MaxDetails)
    Write-Host "[INFO] 待抓筆數超過上限 $MaxDetails，本次優先解析最新 $MaxDetails 筆。"
}

$fetchedCount = 0
$parsedCount  = 0
$updatedCount = 0

foreach ($cand in $orderedCandidates) {
    $fetchedCount++
    $rawContent = $null
    $srcTag = "TWSE_ETFORTUNE"

    if ($cand.Market -eq "TWSE") {
        if ($script:twseTripped) { continue }
        $rawContent = Get-HttpText -Url $cand.Url -Referer $TwseListReferer -Circuit "TWSE"
        $srcTag = "TWSE_ETFORTUNE"
    } else {
        if ($script:tpexTripped) { continue }
        $detJson = Post-FormText -Url $cand.Url -FormBody $cand.Params
        if (-not [string]::IsNullOrWhiteSpace($detJson)) {
            try {
                $detArr = $detJson | ConvertFrom-Json
                $detObj = if ($detArr -is [System.Array]) { $detArr[0] } else { $detArr }
                if ($detObj) {
                    $rawContent = ([string]$detObj.subject) + "`n" + ([string]$detObj.description)
                }
            } catch {}
        }
        $srcTag = "TPEX_ETFINFO"
    }

    if ($rawContent) {
        $rec = Parse-AnnouncementDetail -RawContent $rawContent -FallbackCode $cand.Fund -AnnDate $cand.AnnDate -SourceTag $srcTag
        if ($rec) {
            $parsedCount++
            if (Merge-ParsedRecord -Rec $rec) {
                $updatedCount++
            }
        }
    }

    if (($fetchedCount % 100) -eq 0 -or $fetchedCount -eq $orderedCandidates.Count) {
        Write-Host ("   [DETAIL {0}/{1}] 成功解析占比={2}，寫入/更新={3}" -f $fetchedCount, $orderedCandidates.Count, $parsedCount, $updatedCount)
    }
    if ($cand.Market -eq "TWSE") {
        Start-Sleep -Milliseconds 110
    } else {
        Start-Sleep -Milliseconds 55
    }
}

# ============================================================================
# 3B. 第一階段評價結果 -> 第二階段實際公告補漏追蹤
#     針對 TWSE 列表高流量日偶發漏列第二階段連結者（如 00995A / 009805），
#     讀取第一階段內文之「現金收益公布日期」並直查對應第二階段公告補齊。
# ============================================================================
$stage1FollowUps = [System.Collections.Generic.List[object]]::new()
foreach ($s1 in $twseStage1List) {
    $hasMatch = $false
    if ($dbItems.ContainsKey($s1.Fund)) {
        try {
            $s1Dt = [DateTime]::ParseExact($s1.AnnDate, "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
            foreach ($entry in $dbItems[$s1.Fund].Values) {
                $exDt = [DateTime]::ParseExact([string]$entry['exDate'], "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
                $diff = ($exDt - $s1Dt).TotalDays
                if ($diff -ge 0 -and $diff -le 40) { $hasMatch = $true; break }
            }
        } catch {}
    }
    if (-not $hasMatch) { $stage1FollowUps.Add($s1) }
}

if ($stage1FollowUps.Count -gt 0 -and (-not $script:twseTripped)) {
    $maxS1 = [Math]::Min(120, $stage1FollowUps.Count)
    Write-Host "-> [補漏] 偵測到 $($stage1FollowUps.Count) 筆 TWSE 第一階段評價結果尚缺第二階段組成，追蹤最新 $maxS1 筆..."
    $s1Recovered = 0
    for ($si = 0; $si -lt $maxS1; $si++) {
        if ($script:twseTripped) { break }
        $s1 = $stage1FollowUps[$si]
        $s1Html = Get-HttpText -Url $s1.Url -Referer $TwseListReferer -Circuit "TWSE"
        if ($s1Html) {
            $s1Clean = ConvertTo-CleanPlainText -Html $s1Html
            $mPub = [regex]::Match($s1Clean, '現金收益公布日期\s*[:：]\s*([0-9]{2,4}\s*[\/\-\.年]\s*[0-9]{1,2}\s*[\/\-\.月]\s*[0-9]{1,2}\s*日?)')
            if ($mPub.Success) {
                $pubIso = ConvertTo-IsoDate -Raw $mPub.Groups[1].Value
                if ($pubIso) {
                    $pubYmd = $pubIso -replace '-', ''
                    foreach ($trySeq in @(1, 2)) {
                        if ($script:twseTripped) { break }
                        $s2Url = "$TwseBaseUrl/zh/ETFortune/announcement?company=$($s1.Company)&date=$pubYmd&seq=$trySeq&fund=$($s1.Fund)&type=distribution"
                        if ($trySeq -eq 1) {
                            $s2Html = Get-HttpText -Url $s2Url -Referer $TwseListReferer -Circuit "TWSE"
                        } else {
                            $s2Html = Get-HttpText -Url $s2Url -Referer $TwseListReferer -Retries 0 -Circuit "TWSE" -IgnoreCircuit
                        }
                        if ($s2Html) {
                            $rec2 = Parse-AnnouncementDetail -RawContent $s2Html -FallbackCode $s1.Fund -AnnDate $pubIso -SourceTag "TWSE_ETFORTUNE"
                            if ($rec2) {
                                if (Merge-ParsedRecord -Rec $rec2) {
                                    $updatedCount++
                                    $s1Recovered++
                                }
                                break
                            }
                        }
                        Start-Sleep -Milliseconds 90
                    }
                }
            }
        }
        Start-Sleep -Milliseconds 100
    }
    Write-Host "   [補漏完成] 成功由第一階段追蹤補齊 $s1Recovered 筆遺漏之官方配息組成。"
}

# ============================================================================
# 4. 整理排序、最終防呆驗證並輸出 etf_div_composition_db.json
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
    source       = "證交所 ETF e添富 (TWSE ETFortune) ＋ 櫃買中心 ETF 訊息中心 (TPEx) 官方配息公告"
    count        = $sortedItems.Count
    totalRecords = $totalRecords
    items        = $sortedItems
}

$jsonText = $payload | ConvertTo-Json -Depth 10
if ([string]::IsNullOrWhiteSpace($jsonText) -or $jsonText.Length -lt 500) {
    throw "防呆攔截：產出之 $OutputPath 長度異常 ($($jsonText.Length) bytes)，中止寫入以保護既有資料庫！"
}
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$resolvedOut = if ([System.IO.Path]::IsPathRooted($OutputPath)) { $OutputPath } else { Join-Path (Get-Location) $OutputPath }
[System.IO.File]::WriteAllText($resolvedOut, $jsonText, $utf8NoBom)

$httpClient.Dispose()
$handler.Dispose()

Write-Host ""
Write-Host "[OK] 已更新 $OutputPath ：共 $($sortedItems.Count) 檔 ETF、累計 $totalRecords 筆官方配息組成（本次新增/更新 $updatedCount 筆，清理異常舊紀錄 $cleanedBadExisting 筆）"
foreach ($watch in @("00878", "00919", "0056", "00713", "00929", "0050", "00937B", "00679B", "00406A", "00401A", "00984A", "00980D")) {
    if ($sortedItems.Contains($watch)) {
        $wRows = $sortedItems[$watch]
        $firstEx = $wRows[0]['exDate']
        $lastEx  = $wRows[$wRows.Count - 1]['exDate']
        Write-Host ("   -> {0,-6}: {1,2} 期 ({2} ~ {3})" -f $watch, $wRows.Count, $firstEx, $lastEx)
    }
}
