#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FlowSystem ETF 淨值組成外掛爬蟲 v5.0 (Phase 1+2 全市場升級版 — 17 家投信 JSON 攔截 + 自動探勘擴編 + 三層防呆)：
台灣 17 家投信 ETF 淨值組成（基本面額 A / 收益平準金 B / 資本損益平準金 C）
部署路徑：scripts/update_etf_nav_comp.py
輸出檔案：etf_nav_comp_db.json（位於倉庫根目錄）

v3.1 (Step 2A) 更新重點：
  1. 第一階段 9 大投信（元大、國泰、群益、復華、富邦、中信、凱基、統一、大華銀）全數保留不動，
     並補齊 SYS_08 預設清單漏網的 2 檔：群益 00927、中信 00891（第一階段 9 家共 30 檔）。
  2. 新增第二階段 8 家新投信主力代表（共 18 檔）：
     野村、台新（含原新光）、永豐、富蘭克林華美、兆豐、第一金、聯邦、玉山（原保德信）。
  3. 新增「永豐投信 (B) 分項收益平準金」解析器（自動加總 利息淨收入 + 股利淨收入）。
  4. 啟用 Playwright 資源封鎖（略過 image/media/font），大幅加快 48 檔與未來 100+ 檔抓取速度。
  5. 新增 --stage 1 / 2a / all 參數（預設 all），可單獨快速實測 Step 2A 的 8 家新投信。
"""

import argparse
import datetime
import json
import os
import re
import sys
import ssl
import time
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TW_TZ = datetime.timezone(datetime.timedelta(hours=8))

# === Step 2B 核心穩定 9 大投信（共 146 檔，全數為官網實測驗證網址與代碼）===
CORE_PROVIDERS: Dict[str, Dict[str, Any]] = {
    "yuanta": {
        "name": "元大投信",
        "targets": [
            ("0056", "元大高股息", "https://www.yuantafunds.com/myfund/information/1084"),
            ("00713", "元大台灣高息低波", "https://www.yuantafunds.com/myfund/information/1164"),
            ("00850", "元大臺灣ESG永續", "https://www.yuantafunds.com/myfund/information/1198"),
            ("00940", "元大台灣價值高息", "https://www.yuantafunds.com/myfund/information/1245"),
            ("00679B", "元大美債20年", "https://www.yuantafunds.com/myfund/information/1151"),
            ("00720B", "元大投資級公司債", "https://www.yuantafunds.com/myfund/information/1175"),
            ("00751B", "元大AAA至A公司債", "https://www.yuantafunds.com/myfund/information/1181"),
            ("00967B", "元大優息美債", "https://www.yuantafunds.com/myfund/information/1247?navTab=3"),
        ],
        "wait_text": "收益平準金",
        "prefer_http": True,
        "allow_http_fallback": True,
        "delay": 0.35,
    },
    "cathay": {
        "name": "國泰投信",
        "targets": [
            ("00878", "國泰永續高股息", "https://www.cathaysite.com.tw/ETF/detail/ECN?tab=etf2"),
            ("00922", "國泰台灣領袖50", "https://www.cathaysite.com.tw/ETF/detail/EDO?tab=etf2"),
            ("00400A", "主動國泰動能高息", "https://www.cathaysite.com.tw/ETF/detail/EEA?tab=etf2"),
            ("00916", "國泰全球品牌50", "https://www.cathaysite.com.tw/ETF/detail/EDF?tab=etf2"),
            ("00687B", "國泰20年美債", "https://www.cathaysite.com.tw/ETF/detail/EA8?tab=etf2"),
            ("00933B", "國泰10Y+金融債", "https://www.cathaysite.com.tw/ETF/detail/EDT?tab=etf2"),
            ("00725B", "國泰投資級公司債", "https://www.cathaysite.com.tw/ETF/detail/EAJ?tab=etf2"),
            ("00726B", "國泰新興投等債", "https://www.cathaysite.com.tw/ETF/detail/EAK?tab=etf2"),
            ("00761B", "國泰A級公司債", "https://www.cathaysite.com.tw/ETF/detail/EBE?tab=etf2"),
        ],
        "click_texts": ["查看"],
        "delay": 0.7,
        "allow_http_fallback": True,
    },
    "fubon": {
        "name": "富邦投信",
        "targets": [
            ("00900", "富邦特選高股息30", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00900"),
            ("00730", "富邦臺灣優質高息", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00730"),
            ("006208", "富邦台50", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=006208"),
            ("009802", "富邦旗艦50", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=009802"),
            ("009809", "富邦淨零ESG50", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=009809"),
            ("0052", "富邦科技", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=0052"),
            ("00405A", "主動富邦台灣龍耀", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00405A"),
            ("009814", "富邦標普500", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=009814"),
            ("00740B", "富邦全球投等債", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00740B"),
            ("00741B", "富邦全球非投等債", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00741B"),
            ("00982D", "主動富邦動態入息", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00982D"),
            ("00983D", "主動富邦複合收益", "https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId=00983D"),
        ],
        "click_selectors": [
            "tbody a:has-text('淨值組成')",
            "tbody button:has-text('淨值組成')",
            "td a:has-text('淨值組成')",
            "a:has-text('淨值組成')",
        ],
        "prefer_http": True,
        "allow_http_fallback": True,
        "delay": 0.25,
    },
    "fhtrust": {
        "name": "復華投信",
        "targets": [
            ("00929", "復華台灣科技優息", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF21"),
            ("00712", "復華富時不動產", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF07"),
            ("00731", "復華富時高息低波", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF08"),
            ("00924", "復華S&P500成長", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF20"),
            ("00949", "復華日本龍頭", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF22"),
            ("00877", "復華中國5G", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF19"),
            ("00991A", "主動復華未來50", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF23"),
            ("00998A", "主動復華金融股息", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF24"),
            ("00986D", "主動復華金融債息", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF25"),
            ("00409A", "主動復華全球50", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF26"),
            ("00418A", "主動復華台灣新星", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF27"),
            ("00983T", "平衡復華精準高息", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF28"),
            ("00710B", "復華彭博非投等債", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF05"),
            ("00711B", "復華彭博新興債", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF06"),
            ("00758B", "復華能源債", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF10"),
            ("00759B", "復華製藥債", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF11"),
            ("00760B", "復華新興企業債", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF12"),
            ("00768B", "復華20年美債", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF14"),
            ("00789B", "復華公司債A3", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF16"),
            ("00791B", "復華信用債1-5", "https://www.fhtrust.com.tw/ETF/etf_detail/ETF18"),
        ],
        "click_texts": ["淨值組成"],
        "delay": 0.4,
    },
    "kgi": {
        "name": "凱基投信",
        "targets": [
            ("00915", "凱基優選高股息30", "https://www.kgifund.com.tw/Fund/Detail?fundID=J015"),
            ("00938", "凱基優選30", "https://www.kgifund.com.tw/Fund/Detail?fundID=J017"),
            ("00952", "凱基台灣AI50", "https://www.kgifund.com.tw/Fund/Detail?fundID=J020"),
            ("00926", "凱基全球菁英55", "https://www.kgifund.com.tw/Fund/Detail?fundID=J016"),
            ("00980T", "平衡凱基美國TOP", "https://www.kgifund.com.tw/Fund/Detail?fundID=J021"),
            ("00981T", "平衡凱基雙核收息", "https://www.kgifund.com.tw/Fund/Detail?fundID=J022"),
            ("009816", "凱基台灣TOP50", "https://www.kgifund.com.tw/Fund/Detail?fundID=J023"),
            ("00407A", "主動凱基台灣", "https://www.kgifund.com.tw/Fund/Detail?fundID=J024"),
            ("00945B", "凱基美國非投等債", "https://www.kgifund.com.tw/Fund/Detail?fundID=J018"),
            ("00950B", "凱基A級公司債", "https://www.kgifund.com.tw/Fund/Detail?fundID=J019"),
            ("00749B", "凱基新興債10+", "https://www.kgifund.com.tw/Fund/Detail?fundID=J002"),
            ("00750B", "凱基科技債10+", "https://www.kgifund.com.tw/Fund/Detail?fundID=J003"),
            ("00777B", "凱基AAA至A公司債", "https://www.kgifund.com.tw/Fund/Detail?fundID=J004"),
            ("00778B", "凱基金融債20+", "https://www.kgifund.com.tw/Fund/Detail?fundID=J005"),
            ("00779B", "凱基美債25+", "https://www.kgifund.com.tw/Fund/Detail?fundID=J006"),
            ("00840B", "凱基IG精選15+", "https://www.kgifund.com.tw/Fund/Detail?fundID=J007"),
            ("00841B", "凱基AAA-AA公司債", "https://www.kgifund.com.tw/Fund/Detail?fundID=J009"),
            ("00890B", "凱基ESG BBB債15+", "https://www.kgifund.com.tw/Fund/Detail?fundID=J014"),
        ],
        "click_selectors": [
            "a:has-text('淨值組成')",
            "button:has-text('淨值組成')",
            "span:has-text('淨值組成')",
        ],
        "click_texts": ["淨值組成"],
        "delay": 0.4,
    },
    "taishin": {
        "name": "台新投信（含原新光）",
        "targets": [
            ("00936", "台新永續高息中小", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00936"),
            ("00962", "台新AI優息動能", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00962"),
            ("00904", "台新臺灣半導體30", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00904"),
            ("00947", "台新臺灣IC設計", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00947"),
            ("00951", "台新日本半導體", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00951"),
            ("009805", "台新美國電力基建", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/009805"),
            ("009806", "台新標普500", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/009806"),
            ("009807", "台新標普科技精選", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/009807"),
            ("00851", "台新全球AI", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00851"),
            ("00703", "台新MSCI中國", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00703"),
            ("00416A", "主動台新臺灣中小", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00416A"),
            ("00986A", "主動台新龍頭成長", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00986A"),
            ("00987A", "主動台新優勢成長", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00987A"),
            ("00734B", "台新JPM新興債", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00734B"),
            ("00775B", "台新投等債15+", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00775B"),
            ("00842B", "台新美元銀行債", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00842B"),
            ("00844B", "台新15年IG金融債", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00844B"),
            ("00867B", "台新A-BBB電信債", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00867B"),
            ("00942B", "台新美A公司債20+", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00942B"),
            ("00970B", "台新BBB投等債20+", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00970B"),
            ("00980B", "台新特選IG債10+", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00980B"),
            ("00989B", "台新美國非投等債", "https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/00989B"),
        ],
        "click_steps": [
            ["a:has-text('歷史淨值')", "button:has-text('歷史淨值')", "[role='tab']:has-text('歷史淨值')", "li:has-text('歷史淨值')"],
            ["tbody a:has-text('淨值組成')", "tbody button:has-text('淨值組成')", "td a:has-text('淨值組成')", "td button:has-text('淨值組成')", "a:has-text('淨值組成')", "button:has-text('淨值組成')"],
        ],
        "step_wait_ms": 2000,
        "delay": 0.45,
    },
    "uob": {
        "name": "大華銀投信",
        "targets": [
            ("00918", "大華優利高填息30", "https://www.uobam.com.tw/fund/etf/88329556"),
            ("00959B", "大華投等美債15Y+", "https://www.uobam.com.tw/fund/etf/00515073"),
            ("00983B", "大華優利美公債20", "https://www.uobam.com.tw/fund/etf/00580860"),
            ("00984B", "大華優利美A債15", "https://www.uobam.com.tw/fund/etf/00580854"),
            ("009829", "大華韓國KOSPI 50", "https://www.uobam.com.tw/fund/etf/00719554"),
        ],
        "click_texts": ["淨值組成", "基金淨值"],
        "delay": 0.45,
    },
    "union": {
        "name": "聯邦投信",
        "targets": [
            ("009804", "聯邦台灣精彩50", "https://www.usitc.com.tw/CustCenter/NavDetail"),
        ],
        "wait_text": "收益平準金",
        "prefer_http": True,
        "allow_http_fallback": True,
        "delay": 0.3,
    },
    "firstbank": {
        "name": "第一金投信",
        "targets": [
            ("00728", "第一金工業30", "https://www.fsitc.com.tw/FundDetail.aspx?ID=D90"),
            ("00834B", "第一金金融債10+", "https://www.fsitc.com.tw/FundDetail.aspx?ID=101"),
            ("00910", "第一金太空衛星", "https://www.fsitc.com.tw/FundDetail.aspx?ID=167"),
            ("00981B", "第一金優選非投債", "https://www.fsitc.com.tw/FundDetail.aspx?ID=177"),
            ("00994A", "主動第一金台股優選", "https://www.fsitc.com.tw/FundDetail.aspx?ID=182"),
            ("00408A", "主動第一金台股優股息", "https://www.fsitc.com.tw/FundDetail.aspx?ID=183"),
        ],
        "click_steps": [
            ["#liEditTabs2 a", "a:has-text('淨值走勢')", "button:has-text('淨值走勢')", "[role='tab']:has-text('淨值走勢')", "li:has-text('淨值走勢')"],
            ["tbody a:has-text('查看')", "tbody a:has-text('淨值組成')", "td a:has-text('淨值組成')", "a:has-text('淨值組成')"],
        ],
        "step_wait_ms": 2000,
        "goto_timeout_ms": 20000,
        "http_timeout": 48,
        "max_consecutive_errors": 4,
        "prefer_http": True,
        "allow_http_fallback": True,
        "delay": 0.4,
    },
}

# === 實驗性 / 備援 8 家投信（可透過 --stage all 或 --providers capital,ctbc 單獨觸發，不拖慢日常 146 檔例行更新）===
EXPERIMENTAL_PROVIDERS: Dict[str, Dict[str, Any]] = {
    "capital": {
        "name": "群益投信",
        "targets": [
            ("00919", "群益台灣精選高息", "https://www.capitalfund.com.tw/etf/product/detail/195/trend"),
            ("00923", "群益台ESG低碳50", "https://www.capitalfund.com.tw/etf/product/detail/365/trend"),
            ("00927", "群益半導體收益", "https://www.capitalfund.com.tw/etf/product/detail/366/trend"),
            ("00946", "群益科技高息成長", "https://www.capitalfund.com.tw/etf/product/detail/388/trend"),
            ("00937B", "群益ESG投等債20+", "https://www.capitalfund.com.tw/etf/product/detail/378/trend"),
        ],
        "click_steps": [
            ["button.etf-trend-table-tbody-tr-td-btn", "button:has-text('查看')", "a:has-text('查看')"],
        ],
        "step_wait_ms": 1800,
    },
    "ctbc": {
        "name": "中國信託投信",
        "targets": [
            ("00891", "中信關鍵半導體", "https://www.ctbcinvestments.com.tw/Etf/88182265"),
            ("00934", "中信成長高股息", "https://www.ctbcinvestments.com.tw/Etf/93150242"),
            ("00948B", "中信優息投資級債", "https://www.ctbcinvestments.com.tw/Etf/93218545"),
        ],
        "click_steps": [
            ["button:has-text('基金淨值')", "a:has-text('基金淨值')"],
            ["button:has-text('查看')", "a:has-text('查看')"],
        ],
        "step_wait_ms": 2000,
    },
    "ezmoney": {
        "name": "統一投信",
        "targets": [
            ("00939", "統一台灣高息動能", "https://www.ezmoney.com.tw/ETF/Fund/Info?fundCode=46YTW"),
        ],
        "click_steps": [
            ["a[href='#value']", "a:has-text('淨值走勢')", "button:has-text('淨值走勢')", "li:has-text('淨值走勢')"],
            [
                "a.get-etf-nav-detail",
                "#value table tbody tr:nth-child(2) td:nth-child(5) a",
                "#value table tr:nth-child(2) td:nth-child(5) a",
                "#value table td:nth-child(5) a",
            ],
        ],
        "step_wait_ms": 2000,
    },
    "nomura": {
        "name": "野村投信",
        "targets": [
            ("00935", "野村臺灣新科技50", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00935"),
            ("00944", "野村趨勢動能高息", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00944"),
            ("00960", "野村全球航運龍頭", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00960"),
            ("00972", "野村日本動能高息", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00972"),
            ("00985A", "主動野村台灣50", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00985A"),
            ("00980A", "主動野村臺灣優選", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00980A"),
            ("00999A", "主動野村臺灣高息", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00999A"),
            ("00987B", "野村10+澳洲公債", "https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo=00987B"),
        ],
        "click_steps": [
            [".tabs .tab:has-text('淨值與收盤價走勢')", "div.tab:has-text('淨值與收盤價走勢')", "a:has-text('淨值與收盤價走勢')", "text=淨值與收盤價走勢"],
            ["LAST_VIS:td.mouse-pointer:has-text('淨值組成')", "LAST_VIS:td:has-text('淨值組成')"],
        ],
        "step_wait_ms": 2000,
        "delay": 0.5,
    },
    "sinopac": {
        "name": "永豐投信",
        "targets": [
            ("00907", "永豐優息存股", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=88&tab_on=2"),
            ("00930", "永豐ESG低碳高息", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=B5&tab_on=2"),
            ("00888", "永豐台灣ESG", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=83&tab_on=2"),
            ("00836B", "永豐10年A公司債", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=72&tab_on=2"),
            ("00857B", "永豐20年美公債", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=76&tab_on=2"),
            ("00856B", "永豐1-3年美公債", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=75&tab_on=2"),
            ("00958B", "永豐ESG銀行債15+", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=D8&tab_on=2"),
            ("00410A", "主動永豐科技趨勢", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=E5&tab_on=2"),
            ("00858", "永豐美國500大", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=77&tab_on=2"),
            ("00901", "永豐智能車供應鏈", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=87&tab_on=2"),
            ("006204", "永豐臺灣加權", "https://sitc.sinopac.com/newweb/sitcFundUnitTrend/page.do?stock_id=37&tab_on=2"),
        ],
        "click_steps": [
            [
                "a.btn_check",
                "table tbody tr:nth-child(2) td:nth-child(3) a",
                "table tbody tr:nth-child(2) td:nth-child(3) img",
                "table tbody tr:nth-child(2) td:nth-child(3)",
            ],
        ],
        "step_wait_ms": 1200,
        "goto_timeout_ms": 45000,
        "allow_http_fallback": False,
        "delay": 0.4,
    },
    "ftft": {
        "name": "富蘭克林華美投信",
        "targets": [
            ("00961", "FT臺灣永續高息", "https://www.ftft.com.tw/etf/product/details/?id=162"),
            ("00905", "FT臺灣Smart", "https://www.ftft.com.tw/etf/product/details/?id=131"),
            ("00982B", "FT投資級債20+", "https://www.ftft.com.tw/etf/product/details/?id=173"),
            ("009831", "FT核心AI電力算力", "https://www.ftft.com.tw/etf/product/details/?id=191"),
        ],
        "click_steps": [
            [".n-tabs-tab:has-text('淨值走勢')", "span.n-tabs-tab__label:has-text('淨值走勢')", "a:has-text('淨值走勢')", "button:has-text('淨值走勢')"],
        ],
        "step_wait_ms": 2200,
        "delay": 0.5,
    },
    "mega": {
        "name": "兆豐投信",
        "targets": [
            ("00932", "兆豐永續高息等權", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=19"),
            ("00921", "兆豐龍頭等權重", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=18"),
            ("00943", "兆豐電子高息等權", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=20"),
            ("00957B", "兆豐US優選投等債", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=21"),
            ("00982T", "平衡兆豐台美動能", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=22"),
            ("00996A", "主動兆豐台灣豐收", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=23"),
            ("009832", "兆豐美國黃金", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=24"),
            ("00690", "兆豐藍籌30", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=5"),
            ("00911", "兆豐洲際半導體", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=16"),
            ("00913", "兆豐台灣晶圓製造", "https://www.megafunds.com.tw/MEGA/etf/trade_comparison_charts2.aspx#fund=17"),
        ],
        "goto_timeout_ms": 25000,
        "max_consecutive_errors": 3,
        "allow_http_fallback": False,
        "delay": 0.5,
    },
    "esunam": {
        "name": "玉山投信（原保德信）",
        "targets": [
            ("009803", "玉山臺灣市值動能50", "https://www.esunam.com/ETF/etf-info/50?tab=1"),
            ("00988B", "玉山嚴選非投債", "https://www.esunam.com/ETF/etf-info/52?tab=1"),
            ("009827", "玉山未來全球算力", "https://www.esunam.com/ETF/etf-info/53?tab=1"),
            ("00413A", "主動玉山關鍵科技", "https://www.esunam.com/ETF/etf-info/54?tab=1"),
            ("009810", "玉山全球藍籌100", "https://www.esunam.com/ETF/etf-info/51?tab=1"),
        ],
        "click_steps": [
            [".tab-item:has-text('績效淨值')", "div:has-text('績效淨值')"],
            ["p.view:has-text('查看')", "text=查看 >> visible=true"],
        ],
        "step_wait_ms": 2200,
        "delay": 0.6,
    },
    "allianz": {
        "name": "安聯投信",
        "targets": [
            ("00984A", "主動安聯台灣高息", "https://etf.allianzgi.com.tw/etf-info/E0001?tab=1"),
            ("00993A", "主動安聯台灣", "https://etf.allianzgi.com.tw/etf-info/E0002?tab=1"),
            ("00402A", "主動安聯美國科技", "https://etf.allianzgi.com.tw/etf-info/E0003?tab=1"),
            ("00412A", "主動安聯亞半導體", "https://etf.allianzgi.com.tw/etf-info/E0004?tab=1"),
            ("00426A", "主動安聯台灣龍頭", "https://etf.allianzgi.com.tw/etf-info/E0005?tab=1"),
        ],
        "click_steps": [
            [".tab-item:has-text('淨值走勢')", "div:has-text('淨值走勢')"],
            ["td.choice:has-text('淨值組成') >> visible=true", "text=淨值組成 >> visible=true"],
        ],
        "step_wait_ms": 2000,
        "delay": 0.5,
    },
    "blackrock": {
        "name": "貝萊德投信",
        "targets": [
            ("00985D", "主動貝萊德優投等", "https://www.blackrock.com/tw/products/349339/fund/1489751333078.ajax?tab=nav-component-table&fileType=json"),
            ("00991B", "貝萊德A級公司債", "https://www.blackrock.com/tw/products/351827/fund/1489751333078.ajax?tab=nav-component-table&fileType=json"),
            ("009813", "貝萊德標普卓越50", "https://www.blackrock.com/tw/products/345655/fund/1489751333078.ajax?tab=nav-component-table&fileType=json"),
            ("009826", "貝萊德世界股票", "https://www.blackrock.com/tw/products/351824/fund/1489751333078.ajax?tab=nav-component-table&fileType=json"),
            ("009834", "貝萊德全球新興市場債", "https://www.blackrock.com/tw/products/354408/fund/1489751333078.ajax?tab=nav-component-table&fileType=json"),
            ("009835", "貝萊德美國高息股", "https://www.blackrock.com/tw/products/354409/fund/1489751333078.ajax?tab=nav-component-table&fileType=json"),
        ],
        "prefer_http": True,
        "allow_http_fallback": True,
        "delay": 0.25,
    },
    "abfunds": {
        "name": "聯博投信",
        "targets": [
            ("00984D", "主動聯博全球非投", "https://www.abfunds.com.tw/zh-tw/etf/active/fixed-income/abitl-select-global-high-yield-active-etf.-.TW00000984D0.html"),
            ("00980D", "主動聯博投等入息", "https://www.abfunds.com.tw/zh-tw/etf/active/fixed-income/abitl-ig-corp-income-active-etf.-.TW00000980D8.html"),
            ("00404A", "主動聯博動能50", "https://www.abfunds.com.tw/zh-tw/etf/active/equities/abitl-taiwan-momentum-equity-premium-income-50-active-etf.-.TW00000404A5.html"),
            ("00423A", "主動聯博全球高息", "https://www.abfunds.com.tw/zh-tw/etf/active/equities/abitl-global-high-dividend-plus-active-etf.-.TW00000423A5.html"),
            ("00425A", "主動聯博未來龍頭", "https://www.abfunds.com.tw/zh-tw/etf/active/equities/abitl-disruptive-innovation-leader-active-etf.-.TW00000425A0.html"),
        ],
        "wait_text": "收益平準金",
        "delay": 0.5,
    },
    "hnitc": {
        "name": "華南永昌投信",
        "targets": [
            ("009808", "華南永昌優選50", "https://www.hnfunds.com.tw/etf/overview/009808"),
        ],
        "click_steps": [
            ["td.cursor-pointer:has-text('查看') >> visible=true", "td:has-text('查看') >> visible=true"],
        ],
        "step_wait_ms": 1800,
        "delay": 0.5,
    },
    "jpmorgan": {
        "name": "摩根投信",
        "targets": [
            ("00401A", "主動摩根台灣鑫收", "https://am.jpmorgan.com/tw/zh/asset-management/twetf/products/jpmorgan-taiwan-taiwan-equity-high-income-active-etf-tw00000401a1"),
            ("00989A", "主動摩根美國科技", "https://am.jpmorgan.com/tw/zh/asset-management/twetf/products/jpmorgan-taiwan-u-s-tech-leaders-active-etf-tw00000989a5"),
            ("00421A", "主動摩根日本鑫收", "https://am.jpmorgan.com/tw/zh/asset-management/twetf/products/jpmorgan-taiwan-japan-equity-high-income-active-etf-tw00000421a9"),
            ("00422A", "主動摩根歐洲鑫收", "https://am.jpmorgan.com/tw/zh/asset-management/twetf/products/jpmorgan-taiwan-europe-equity-high-income-active-etf-tw00000422a7"),
        ],
        "click_steps": [
            ["a[href='#historical-price']", "a:has-text('歷史淨值')"],
        ],
        "step_wait_ms": 2000,
        "delay": 0.6,
    },
    "schroders": {
        "name": "施羅德投信",
        "targets": [
            ("00419A", "主動施羅德AI台股", "https://www.schroders.com/zh-tw/tw/individual/fund-centre/etf/?language=zh-tw&location=tw&channel=etf&clientId=schdr&clientVersion=v1&externalId=SCHDR_F00002KHVY&r=%2Ffund%2FSCHDR_F00002KHVY%2F&fundName=AIETF"),
        ],
        "click_steps": [
            ["button:has-text('淨值組成')", "a:has-text('淨值組成')"],
        ],
        "step_wait_ms": 2500,
        "delay": 0.6,
    },
}

ALL_PROVIDERS: Dict[str, Dict[str, Any]] = {**CORE_PROVIDERS, **EXPERIMENTAL_PROVIDERS}

# === Phase 2：各投信官方 ETF 總覽頁自動探勘設定（自動解析代號 -> 官網明細頁網址，快取至 etf_nav_comp_urls.json）===
PROVIDER_DISCOVERY_CONFIG: Dict[str, Dict[str, Any]] = {
    "yuanta": {
        "index_urls": ["https://www.yuantafunds.com/myfund/etf"],
        "href_pattern": r"/myfund/information/\d+",
        "base": "https://www.yuantafunds.com",
    },
    "fubon": {
        "index_urls": ["https://websys.fsit.com.tw/FubonETF/Trade/Pcf.aspx"],
        "href_pattern": r"(?:Nav\.aspx|Pcf\.aspx|Fund/Index\.aspx)\?[^\s<>]*stock=",
        "base": "https://websys.fsit.com.tw/FubonETF/Trade/",
    },
    "cathay": {
        "index_urls": ["https://www.cathaysite.com.tw/ETF"],
        "href_pattern": r"/ETF/detail/[A-Za-z0-9]+",
        "base": "https://www.cathaysite.com.tw",
        "append_query": "?tab=etf2",
    },
    "ctbc": {
        "index_urls": ["https://www.ctbcinvestments.com.tw/Etf"],
        "href_pattern": r"/Etf/\d{6,10}",
        "base": "https://www.ctbcinvestments.com.tw",
    },
    "capital": {
        "index_urls": ["https://www.capitalfund.com.tw/etf/product"],
        "href_pattern": r"/etf/product/detail/\d+",
        "base": "https://www.capitalfund.com.tw",
        "append_path": "/trend",
    },
    "ezmoney": {
        "index_urls": ["https://www.ezmoney.com.tw/ETF/Fund/Info"],
        "href_pattern": r"/ETF/Fund/Info\?fundCode=[A-Za-z0-9]+",
        "base": "https://www.ezmoney.com.tw",
    },
    "sinopac": {
        "index_urls": ["https://sitc.sinopac.com/newweb/etf/index.do"],
        "href_pattern": r"sitcFundUnitTrend/page\.do\?stock_id=[A-Za-z0-9]+",
        "base": "https://sitc.sinopac.com/newweb/",
        "append_query": "&tab_on=2",
    },
    "ftft": {
        "index_urls": ["https://www.ftft.com.tw/etf/product/"],
        "href_pattern": r"/etf/product/details/\?id=\d+",
        "base": "https://www.ftft.com.tw",
    },
    "esunam": {
        "index_urls": ["https://www.esunam.com/ETF"],
        "href_pattern": r"/ETF/etf-info/\d+",
        "base": "https://www.esunam.com",
        "append_query": "?tab=1",
    },
    "nomura": {
        "index_urls": [],
        "href_pattern": r"product-description\?fundNo=[A-Za-z0-9]+",
        "base": "https://www.nomurafunds.com.tw",
    },
    "taishin": {
        "index_urls": [],
        "href_pattern": r"/ETF/Home/ETFSeriesDetail/[A-Za-z0-9]+",
        "base": "https://www.tsit.com.tw",
    },
}

PROVIDER_NAME_RULES = [
    ("元大", "yuanta"), ("富邦", "fubon"), ("國泰", "cathay"),
    ("群益", "capital"), ("凱基", "kgi"), ("復華", "fhtrust"),
    ("統一", "ezmoney"), ("中國信託", "ctbc"), ("中信", "ctbc"),
    ("台新", "taishin"), ("新光", "taishin"), ("大華", "uob"),
    ("永豐", "sinopac"), ("野村", "nomura"), ("聯邦", "union"),
    ("玉山", "esunam"), ("保德信", "esunam"), ("兆豐", "mega"),
    ("第一金", "firstbank"), ("富蘭克林華美", "ftft"), ("FT", "ftft"),
    ("安聯", "allianz"), ("貝萊德", "blackrock"), ("聯博", "abfunds"),
    ("華南永昌", "hnitc"), ("摩根", "jpmorgan"), ("施羅德", "schroders"),
]


def load_distributing_candidates(min_scale_yi: float = 1.0, base_dir: Optional[str] = None) -> Dict[str, List[Tuple[str, str, float]]]:
    """從 etf_scale_db.json 與配息資料庫找出各投信尚未納入清單的配息與新掛牌主動式 ETF（排除不配息、槓反與期信）。"""
    search_dirs = []
    if base_dir:
        search_dirs.append(base_dir)
    script_dir = os.path.dirname(os.path.abspath(__file__))
    search_dirs.extend([os.getcwd(), script_dir, os.path.dirname(script_dir)])

    def _load_json_first(fname: str) -> Optional[Dict[str, Any]]:
        for d in search_dirs:
            fp = os.path.join(d, fname)
            if os.path.isfile(fp):
                try:
                    with open(fp, "r", encoding="utf-8") as f:
                        return json.load(f)
                except Exception:
                    pass
        return None

    scale_db = _load_json_first("etf_scale_db.json")
    if not scale_db or not scale_db.get("months"):
        return {}
    div_cal = _load_json_first("etf_div_calendar.json") or {}
    div_comp = _load_json_first("etf_div_composition_db.json") or {}
    div_codes = set((div_cal.get("items") or {}).keys()) | set((div_comp.get("items") or {}).keys())

    existing = {t[0].upper() for cfg in ALL_PROVIDERS.values() for t in cfg.get("targets", [])}
    latest_ym = sorted(scale_db["months"].keys())[-1]
    scale_items = (scale_db["months"].get(latest_ym) or {}).get("items") or {}
    cat = scale_db.get("catalog") or {}

    out: Dict[str, List[Tuple[str, str, float]]] = {}
    for code, it in scale_items.items():
        c = str(code).strip().upper()
        if c in existing or c in NO_DIV_CODES or c.endswith(("L", "R", "U")):
            continue
        is_new_active = c.endswith(("A", "D", "T")) or c.startswith(("0098", "0099", "004"))
        if div_codes and c not in div_codes and not is_new_active:
            continue
        nm = str((cat.get(c) or {}).get("name") or "").strip()
        if not nm or any(bad in nm for bad in ("正2", "反1", "槓桿", "反向", "期", "不配息")):
            continue
        raw_s = parse_float((it or {}).get("scale") or (it or {}).get("aum")) or 0.0
        scale_yi = raw_s / 1e8 if raw_s > 1e6 else raw_s
        if scale_yi < min_scale_yi:
            continue
        clean_nm = nm.replace("主動", "").replace("平衡", "")
        pid_hit = None
        for kw, pid in PROVIDER_NAME_RULES:
            if kw in clean_nm:
                pid_hit = pid
                break
        if pid_hit:
            out.setdefault(pid_hit, []).append((c, nm, round(scale_yi, 2)))
    for pid in out:
        out[pid].sort(key=lambda x: -x[2])
    return out


def load_url_cache(cache_path: str) -> Dict[str, Any]:
    if os.path.isfile(cache_path):
        try:
            with open(cache_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and isinstance(data.get("providers"), dict):
                data.setdefault("noNavComp", {"updatedAt": "", "ttlDays": 30, "codes": {}})
                return data
        except Exception:
            pass
    return {"updatedAt": "", "providers": {}, "noNavComp": {"updatedAt": "", "ttlDays": 30, "codes": {}}}


def is_in_no_nav_comp_cache(url_cache: Dict[str, Any], code: str, today: str) -> bool:
    """檢查該標的近期是否已實測確認官網無平準金組成（預設 30 天內略過以控管排程效能）。"""
    no_nav = url_cache.get("noNavComp") or {}
    codes_map = no_nav.get("codes") or {}
    entry = codes_map.get(str(code).strip().upper())
    if not entry:
        return False
    ttl_days = int(no_nav.get("ttlDays", 30))
    checked_at = entry.get("checkedAt", "") if isinstance(entry, dict) else str(entry)
    if len(checked_at) == 10:
        try:
            d1 = datetime.date.fromisoformat(checked_at)
            d2 = datetime.date.fromisoformat(today)
            return (d2 - d1).days <= ttl_days
        except Exception:
            return False
    return False


def mark_no_nav_comp_cache(url_cache: Dict[str, Any], code: str, pid: str, today: str, reason: str = "official_no_nav_comp") -> None:
    no_nav = url_cache.setdefault("noNavComp", {"updatedAt": today, "ttlDays": 30, "codes": {}})
    no_nav.setdefault("ttlDays", 30)
    codes_map = no_nav.setdefault("codes", {})
    codes_map[str(code).strip().upper()] = {
        "checkedAt": today,
        "provider": pid,
        "reason": reason,
    }
    no_nav["updatedAt"] = today


def clear_no_nav_comp_cache(url_cache: Dict[str, Any], code: str) -> None:
    codes_map = (url_cache.get("noNavComp") or {}).get("codes")
    if isinstance(codes_map, dict):
        codes_map.pop(str(code).strip().upper(), None)


def discover_provider_urls(
    page: Any,
    pid: str,
    needed_codes: List[str],
    url_cache: Dict[str, Any],
    today: str,
) -> Dict[str, str]:
    """造訪投信官方 ETF 總覽頁一次，擷取缺口標的之真實個股頁網址並寫入快取（7 天內重複使用快取）。"""
    cfg = PROVIDER_DISCOVERY_CONFIG.get(pid)
    if not cfg or not needed_codes:
        return {}
    p_cache = url_cache.setdefault("providers", {}).setdefault(pid, {"updatedAt": "", "urls": {}})
    cached_urls: Dict[str, str] = dict(p_cache.get("urls") or {})
    # 若快取 7 天內已更新且涵蓋所有需求代號，直接沿用零耗時
    last_dt = str(p_cache.get("updatedAt") or "")
    cache_fresh = False
    if last_dt and len(last_dt) == 10:
        try:
            d1 = datetime.date.fromisoformat(last_dt)
            d2 = datetime.date.fromisoformat(today)
            cache_fresh = (d2 - d1).days <= 7
        except Exception:
            cache_fresh = False
    if cache_fresh and all(c in cached_urls for c in needed_codes):
        return {c: cached_urls[c] for c in needed_codes if c in cached_urls}

    needed_set = set(needed_codes)
    found: Dict[str, str] = dict(cached_urls)
    href_re = re.compile(cfg["href_pattern"], re.IGNORECASE)
    code_re = re.compile(r"\b(00\d{2,4}[A-Z]?)\b")
    base = cfg.get("base", "").rstrip("/")
    append_path = cfg.get("append_path", "")
    append_query = cfg.get("append_query", "")

    # 富邦 / 野村 / 台新官網採用固定參數格式
    if pid == "fubon":
        for c in needed_codes:
            if c not in found:
                found[c] = f"https://websys.fsit.com.tw/FubonETF/Fund/Nav.aspx?stkId={c}"
    elif pid == "nomura":
        for c in needed_codes:
            if c not in found:
                found[c] = f"https://www.nomurafunds.com.tw/ETFWEB/product-description?fundNo={c}"
    elif pid == "taishin":
        for c in needed_codes:
            if c not in found:
                found[c] = f"https://www.tsit.com.tw/ETF/Home/ETFSeriesDetail/{c}"
    elif pid == "yuanta":
        # 元大首頁 SSR HTML 內嵌所有 ETF 的 ("FUND_ID","00xxx") 對照
        try:
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            req = urllib.request.Request("https://www.yuantafunds.com/", headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=20, context=ctx) as resp:
                raw_yt = resp.read().decode("utf-8", errors="ignore")
            for m_yt in re.finditer(r'"(\d{4})","(00\d{2,4}[A-Z]?)"', raw_yt):
                c_yt = m_yt.group(2).upper()
                if c_yt in needed_set:
                    found[c_yt] = f"https://www.yuantafunds.com/myfund/information/{m_yt.group(1)}"
        except Exception as exc:
            print(f"   [DISCOVER-WARN] yuanta 首頁探勘略過：{str(exc)[:80]}")
    else:
        for idx_url in cfg.get("index_urls", []):
            try:
                page.goto(idx_url, wait_until="domcontentloaded", timeout=20000)
                try:
                    page.wait_for_load_state("networkidle", timeout=5000)
                except Exception:
                    pass
                page.wait_for_timeout(1200)
                links = page.evaluate(r"""() => {
                    const res = [];
                    document.querySelectorAll('a[href]').forEach(a => {
                        const href = a.getAttribute('href') || '';
                        const row = a.closest('tr, li, .card, .item, div');
                        const txt = ((a.innerText || '') + ' ' + (row ? (row.innerText || '').slice(0, 120) : '')).replace(/\s+/g, ' ');
                        res.push({ href, txt });
                    });
                    return res;
                }""")
                for item in (links or []):
                    href = str(item.get("href") or "").strip()
                    txt = str(item.get("txt") or "")
                    m_href = href_re.search(href)
                    if not m_href:
                        continue
                    m_code = code_re.search(txt) or code_re.search(href)
                    if not m_code:
                        continue
                    c = m_code.group(1).upper()
                    if c not in needed_set:
                        continue
                    full = href if href.startswith("http") else (f"{base}/{href.lstrip('/')}" if not href.startswith("/") else f"{base}{href}")
                    if append_path and append_path not in full:
                        full = full.rstrip("/") + append_path
                    if append_query and append_query.lstrip("?&") not in full:
                        sep = "&" if "?" in full else "?"
                        full = full + sep + append_query.lstrip("?&")
                    found[c] = full
            except Exception as exc:
                print(f"   [DISCOVER-WARN] {pid} 總覽頁探勘略過：{str(exc)[:80]}")
                continue

    p_cache["updatedAt"] = today
    p_cache["urls"] = found
    url_cache["updatedAt"] = today
    return {c: found[c] for c in needed_codes if c in found}

DOM_TABLE_EXTRACTOR_JS = r"""
() => {
  const cleanNum = (s) => {
    if (s == null) return null;
    const t = String(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    if (!t) return null;
    const v = parseFloat(t[0]);
    return Number.isFinite(v) ? v : null;
  };
  const findDate = (s) => {
    const m = String(s || '').match(/202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2}/);
    if (m) return m[0];
    const mZh = String(s || '').match(/202[4-9]\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/);
    if (mZh) return mZh[0];
    const mRoc = String(s || '').match(/(?:日期\s*[:：]?\s*)(1[01]\d[-/\.]\d{1,2}[-/\.]\d{1,2})/);
    return mRoc ? mRoc[1] : '';
  };

  const tables = Array.from(document.querySelectorAll('table'));
  for (const tbl of tables) {
    const rows = Array.from(tbl.querySelectorAll('tr')).map(tr =>
      Array.from(tr.querySelectorAll('th, td')).map(c => (c.innerText || '').replace(/\s+/g, ' ').trim())
    ).filter(r => r.length >= 2);
    if (rows.length < 2) continue;

    for (let hi = 0; hi < Math.min(3, rows.length - 1); hi++) {
      const hdr = rows[hi];
      let dateCol = -1, faceCol = -1, bCol = -1, bExactCol = -1, cCol = -1, navCol = -1;
      hdr.forEach((h, idx) => {
        if (dateCol < 0 && /日期/.test(h)) dateCol = idx;
        if (faceCol < 0 && /(基本面額|發行面額|面額|\(A\))/.test(h)) faceCol = idx;
        if (bExactCol < 0 && /(\(B\)|B\s*=\s*B1\s*\+\s*B2)/.test(h) && !/\(B[12]\)/.test(h)) bExactCol = idx;
        if (bCol < 0 && /(收益平準金|\(B\))/.test(h) && !/\(B[12]\)/.test(h)) bCol = idx;
        if (cCol < 0 && /(資本.*平準金|\(C\))/.test(h)) cCol = idx;
        if (navCol < 0 && /(基金淨值|每單位淨值|淨值)/.test(h) && !/組成/.test(h)) navCol = idx;
      });
      if (bExactCol >= 0) bCol = bExactCol;
      if (bCol < 0) {
        hdr.forEach((h, idx) => {
          if (bCol < 0 && /(收益平準金|\(B\))/.test(h)) bCol = idx;
        });
      }
      if (bCol >= 0 && cCol >= 0) {
        let bestRow = null;
        let lastYear = '';
        const bodyYrMatch = (document.body ? document.body.innerText : '').match(/202[4-9]/);
        const normIso = (s) => {
          const m = String(s || '').match(/(202[4-9])[-/\.](\d{1,2})[-/\.](\d{1,2})/);
          if (!m) return '';
          return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
        };
        for (let ri = hi + 1; ri < rows.length; ri++) {
          const r = rows[ri];
          const shift = (dateCol < 0 && findDate(r[0]) && r.length > hdr.length) ? 1 : 0;
          const fIdx = faceCol >= 0 ? faceCol + shift : -1;
          const bIdx = bCol >= 0 ? bCol + shift : -1;
          const cIdx = cCol >= 0 ? cCol + shift : -1;
          const nIdx = navCol >= 0 ? navCol + shift : (shift === 1 && cIdx >= 0 && r.length > cIdx + 1 ? cIdx + 1 : -1);
          const fVal = fIdx >= 0 ? cleanNum(r[fIdx]) : null;
          const b = bIdx >= 0 ? cleanNum(r[bIdx]) : null;
          const c = cIdx >= 0 ? cleanNum(r[cIdx]) : null;
          const nVal = nIdx >= 0 ? cleanNum(r[nIdx]) : null;
          if (b !== null && c !== null) {
            if (fVal !== null && nVal !== null && Math.abs((fVal + b + c) - nVal) > 0.25) continue;
            const rawDateCell = dateCol >= 0 ? String(r[dateCol] || '') : r.join(' ');
            const yrInCell = rawDateCell.match(/202[4-9]/);
            if (yrInCell) lastYear = yrInCell[0];
            let dtStr = findDate(rawDateCell);
            if (!dtStr && dateCol >= 0) {
              const mmdd = rawDateCell.match(/(\d{1,2})[/-](\d{1,2})/);
              if (mmdd) {
                const yr = lastYear || (bodyYrMatch ? bodyYrMatch[0] : '');
                if (yr) dtStr = yr + '/' + mmdd[1] + '/' + mmdd[2];
              }
            }
            if (!dtStr) dtStr = findDate(r.join(' '));
            if (!dtStr && tbl.parentElement) dtStr = findDate(tbl.parentElement.innerText || '');
            const iso = normIso(dtStr);
            const cand = {
              mode: 'h-table',
              face: fVal,
              b,
              c,
              nav: nVal !== null ? nVal : (fVal !== null ? Math.round((fVal + b + c) * 10000) / 10000 : null),
              date: dtStr,
              _iso: iso
            };
            if (!bestRow || (iso && (!bestRow._iso || iso >= bestRow._iso))) {
              bestRow = cand;
            }
          }
        }
        if (bestRow) {
          delete bestRow._iso;
          return bestRow;
        }
      }
    }

    let kvFace = null, kvB = null, kvC = null, kvNav = null, kvDate = '';
    let kvInt = null, kvDiv = null;
    for (const r of rows) {
      const k = r[0] || '';
      const vStr = r[1] || '';
      if (k.length > 40) continue;
      if (!kvDate) kvDate = findDate(r.join(' '));
      if (kvFace === null && /(基本面額|發行面額|面額|\(A\))/.test(k)) kvFace = cleanNum(vStr);
      if (kvInt === null && /利息淨收入/.test(k)) kvInt = cleanNum(vStr);
      if (kvDiv === null && /股利淨收入/.test(k)) kvDiv = cleanNum(vStr);
      if (kvB === null && /(收益平準金|\(B\))/.test(k) && vStr.trim() !== '') kvB = cleanNum(vStr);
      if (kvC === null && /(資本.*平準金|\(C\))/.test(k)) kvC = cleanNum(vStr);
      if (kvNav === null && /(基金淨值|每單位淨值|淨值)/.test(k) && !/組成/.test(k)) kvNav = cleanNum(vStr);
    }
    if (kvInt !== null || kvDiv !== null) {
      kvB = Math.round(((kvInt || 0) + (kvDiv || 0)) * 10000) / 10000;
    }
    if (kvB !== null && kvC !== null) {
      if (kvFace !== null && kvNav !== null && Math.abs((kvFace + kvB + kvC) - kvNav) > 0.25) continue;
      if (!kvDate && tbl.parentElement) kvDate = findDate(tbl.parentElement.innerText || '');
      return { mode: 'v-table', face: kvFace, b: kvB, c: kvC, nav: kvNav, date: kvDate };
    }
  }
  return null;
}
"""


def tw_today_str() -> str:
    return datetime.datetime.now(TW_TZ).strftime("%Y-%m-%d")


def normalize_date(raw: Any) -> str:
    s = str(raw or "").strip()
    if not s:
        return tw_today_str()
    # 處理 UTC ISO 時間戳（如富蘭克林華美 navs30 的 2026-12-28T16:00:00Z -> 台灣時間 2026-12-29）
    m_utc = re.match(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$", s)
    if m_utc:
        try:
            dt_utc = datetime.datetime(
                int(m_utc.group(1)), int(m_utc.group(2)), int(m_utc.group(3)),
                int(m_utc.group(4)), int(m_utc.group(5)), int(m_utc.group(6)),
                tzinfo=datetime.timezone.utc,
            )
            return dt_utc.astimezone(TW_TZ).strftime("%Y-%m-%d")
        except Exception:
            pass
    m = re.search(r"(\d{4})[-/\.](\d{1,2})[-/\.](\d{1,2})", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    m = re.search(r"(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    m = re.search(r"^(\d{4})(\d{2})(\d{2})$", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    m = re.search(r"(\d{2,3})[-/\.](\d{1,2})[-/\.](\d{1,2})", s)
    if m:
        yr = int(m.group(1))
        if yr < 1900:
            yr += 1911
        return f"{yr:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return tw_today_str()


def parse_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = re.sub(r"[^0-9.\-]", "", str(val).strip())
    if not s or s in ("-", ".", "-."):
        return None
    try:
        return float(s)
    except ValueError:
        return None


NO_DIV_CODES = {"00757", "00646", "00662", "00924", "009816", "00407A", "009818", "009822"}
_REF_NAV_CACHE: Optional[Dict[str, float]] = None


def _load_ref_nav_map(base_dir: Optional[str] = None) -> Dict[str, float]:
    """載入 etf_nav_history.json 與 etf_scale_db.json 作為全投信交叉比對基準淨值（檔案不存在時靜默回傳空表）。"""
    global _REF_NAV_CACHE
    if _REF_NAV_CACHE is not None and base_dir is None:
        return _REF_NAV_CACHE
    ref: Dict[str, float] = {}
    search_dirs = []
    if base_dir:
        search_dirs.append(base_dir)
    script_dir = os.path.dirname(os.path.abspath(__file__))
    search_dirs.extend([os.getcwd(), script_dir, os.path.dirname(script_dir)])
    seen = set()
    uniq_dirs = []
    for d in search_dirs:
        if d and d not in seen:
            seen.add(d)
            uniq_dirs.append(d)

    # 1. etf_nav_history.json（最準確的每日官方淨值）
    for d in uniq_dirs:
        hp = os.path.join(d, "etf_nav_history.json")
        if os.path.isfile(hp):
            try:
                with open(hp, "r", encoding="utf-8") as f:
                    data = json.load(f)
                for code, arr in (data.get("items") or {}).items():
                    if isinstance(arr, list) and arr:
                        for row in reversed(arr):
                            if isinstance(row, list) and len(row) >= 2:
                                nv = parse_float(row[2] if len(row) >= 3 and row[2] is not None else row[1])
                                if nv is not None and nv > 0:
                                    ref[str(code).strip().upper()] = nv
                                    break
                break
            except Exception:
                pass

    # 2. etf_scale_db.json 作為備援
    for d in uniq_dirs:
        sp = os.path.join(d, "etf_scale_db.json")
        if os.path.isfile(sp):
            try:
                with open(sp, "r", encoding="utf-8") as f:
                    data = json.load(f)
                months = data.get("months") or {}
                for ym in sorted(months.keys(), reverse=True):
                    for code, it in ((months.get(ym) or {}).get("items") or {}).items():
                        c = str(code).strip().upper()
                        if c not in ref and isinstance(it, dict):
                            nv = parse_float(it.get("nav") or it.get("price") or it.get("close"))
                            if nv is not None and nv > 0:
                                ref[c] = nv
                break
            except Exception:
                pass

    if base_dir is None:
        _REF_NAV_CACHE = ref
    return ref


def get_ref_nav(code: Optional[str]) -> Optional[float]:
    if not code:
        return None
    return _load_ref_nav_map().get(str(code).strip().upper())


def is_no_div_etf(code: Optional[str], name: str = "") -> bool:
    c = str(code or "").strip().upper()
    return c in NO_DIV_CODES or ("不配息" in str(name or ""))


def is_valid_bc(
    inc_b: Optional[float],
    cap_c: Optional[float],
    face: Optional[float] = None,
    nav: Optional[float] = None,
    code: Optional[str] = None,
    ref_nav: Optional[float] = None,
) -> bool:
    """
    全投信／全標的 3 層防呆驗證：
    Layer 1：與官方歷史淨值庫交叉比對（偏差 > ±15% 判定頁面錯置／代號誤讀，拒絕寫入）。
    Layer 2：會計恆等式與面額／平準金範圍檢查（面額 > 0、B 介於 -10~10 且 <= 50% 淨值、|A+B+C-NAV| <= max(1.5, 10% NAV)）。
    """
    if ref_nav is None and code:
        ref_nav = get_ref_nav(code)
    # Layer 1：淨值偏差 > ±15% 立即攔截
    if ref_nav is not None and ref_nav > 0 and nav is not None and nav > 0:
        if abs(nav - ref_nav) / ref_nav > 0.15:
            return False
    # Layer 2：面額不得 <= 0
    if face is not None and face <= 0:
        return False
    if inc_b is None or cap_c is None:
        return False
    # 台股 ETF 單單位收益平準金 B 不應 >= 10 元（攔截 113~120 年份、15 元面額與「領袖50」之 50.0 誤抓）
    if not (-10.0 <= inc_b < 10.0):
        return False
    if not (-200.0 <= cap_c <= 500.0):
        return False
    chk_nav = ref_nav if (ref_nav is not None and ref_nav > 0) else nav
    if chk_nav is not None and chk_nav > 0:
        if abs(inc_b) > chk_nav * 0.5:
            return False
    if face is not None and chk_nav is not None and chk_nav > 0:
        tol = max(1.5, chk_nav * 0.10) if ref_nav is not None else 0.25
        if abs((face + inc_b + cap_c) - chk_nav) > tol:
            return False
    return True


def extract_comp_by_identity(text: str) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    """
    針對元大等 <div> 橫向排版頁面：
    從每個日期（202x/MM/DD）後方的數字序列中，先移除百分比（%），再利用會計恆等式
    A(基本面額) + B(收益平準金) + C(資本損益平準金) = 淨值 進行精準數學驗證，
    支援 [NAV, A, B, C] 與 [A, B, C, NAV] 兩種欄位順序（含 0050 非整數面額）。
    """
    if not text or ("收益平準金" not in text):
        return None
    clean = re.sub(r"\s+", " ", text)
    valid_faces = {10.0, 15.0, 20.0, 25.0, 30.0, 35.0, 40.0, 50.0}

    for m in re.finditer(r"(202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2})", clean):
        dt = normalize_date(m.group(1))
        chunk = clean[m.end(): m.end() + 240]
        # 先完整移除百分比（如 67.84%）、註解（如 (註1)）與日期，避免誤抓雜訊數字
        chunk_no_pct = re.sub(r"-?\d+(?:\.\d+)?\s*%", " ", chunk)
        chunk_no_pct = re.sub(r"[\(（]\s*註\s*\d+\s*[\)）]", " ", chunk_no_pct)
        chunk_no_pct = re.sub(r"\b\d{1,2}:\d{2}(?::\d{2})?\b", " ", chunk_no_pct)
        chunk_no_pct = re.sub(r"202[0-9][-/\.]\d{1,2}[-/\.]\d{1,2}", " ", chunk_no_pct)
        nums = [float(x) for x in re.findall(r"(?<![A-Za-z0-9\.])(-?\d+\.\d+|-?\d+)(?![A-Za-z0-9\.])", chunk_no_pct)]
        if len(nums) < 4:
            continue
        # 滑動視窗前 3 個起點，嚴格驗證 A + B + C = NAV 恆等式
        for i in range(min(3, len(nums) - 3)):
            n0, n1, n2, n3 = nums[i], nums[i + 1], nums[i + 2], nums[i + 3]
            # 模式 1：[NAV, A, B, C]（例如 38.97, 25.00, 4.82, 9.15）
            if 5.0 <= n1 <= 100.0 and n0 > 1.0 and abs((n1 + n2 + n3) - n0) <= 0.05 and is_valid_bc(n2, n3, n1, n0):
                return (n1, n2, n3, n0, dt)
            # 模式 2：[A, B, C, NAV]（例如 25.00, 4.82, 9.15, 38.97）
            if 5.0 <= n0 <= 100.0 and n3 > 1.0 and abs((n0 + n1 + n2) - n3) <= 0.05 and is_valid_bc(n1, n2, n0, n3):
                return (n0, n1, n2, n3, dt)
    return None

def extract_comp_from_text(text: str) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    if not text:
        return None
    # 先嘗試 A+B+C=NAV 恆等式列解析（對元大 <div> 橫向列表最精準）
    by_id = extract_comp_by_identity(text)
    if by_id:
        return by_id

    clean = re.sub(r"\s+", " ", text)

    def find_num(patterns: List[str]) -> Optional[float]:
        for pat in patterns:
            m = re.search(pat, clean)
            if m:
                v = parse_float(m.group(1))
                if v is not None and -500.0 <= v <= 5000.0:
                    return v
        return None

    # v3.4+ 嚴格標籤解析：支援 * / ** 與 () / （） / 【】 / [] 註記（含中信收益平準金* 與群益多行註解），且必須同時命中 (B) 與 (C)
    note_pat = r"(?:\s*[*＊]+)?(?:\s*(?:\([^)]*\)|（[^）]*）|【[^】]*】|\[[^\]]*\]))?(?:\s*[*＊]+)?"
    face = find_num([
        rf"\(A\)\s*(?:基本面額|基金面額|發行面額|面額){note_pat}\s*[:：]?\s*(\d+(?:\.\d+)?)",
    ])
    # 永豐投信特例：(B) 收益平準金拆成「利息淨收入」與「股利淨收入」兩列
    split_int = find_num([rf"利息淨收入{note_pat}\s*[:：]?\s*(-?\d+(?:\.\d+)?)"])
    split_div = find_num([rf"股利淨收入{note_pat}\s*[:：]?\s*(-?\d+(?:\.\d+)?)"])
    if split_int is not None or split_div is not None:
        inc_b = round((split_int or 0.0) + (split_div or 0.0), 4)
    else:
        inc_b = find_num([
            rf"\+?\(B\)\s*收益平準金{note_pat}\s*[:：]?\s*(-?\d+(?:\.\d+)?)(?![0-9/年\-\.日%])",
            rf"收益平準金{note_pat}\s*[:：]\s*(-?\d+(?:\.\d+)?)(?![0-9/年\-\.日%])",
        ])
    cap_c = find_num([
        rf"\+?\(C\)\s*資本(?:損益)?平準金{note_pat}\s*[:：]?\s*(-?\d+(?:\.\d+)?)(?![0-9/年\-\.日%])",
        rf"資本(?:損益)?平準金{note_pat}\s*[:：]\s*(-?\d+(?:\.\d+)?)(?![0-9/年\-\.日%])",
    ])
    nav = find_num([
        r"=?\s*基金淨值(?:\(元\)|（元）)?(?:\s*=?\s*[\[【\(（]?\(?A\)?\s*\+\s*\(?B\)?\s*\+\s*\(?C\)?[\]】\)）]?)?\s*[:：]?\s*(\d+(?:\.\d+)?)",
    ])

    # 優先在 (A)/(B) 淨值組成區塊附近找日期，避免誤抓頁面頂端績效表之月底基準日（如 2026/11/30）
    dt_m = None
    anchor_m = re.search(r"\(A\)\s*(?:基本面額|基金面額|發行面額|面額)|基金淨值組成項目|\(B\)\s*收益平準金", clean)
    if anchor_m:
        near = clean[max(0, anchor_m.start() - 500): anchor_m.start() + 120]
        near_dates = list(re.finditer(r"(202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2}|1[01]\d[-/\.]\d{1,2}[-/\.]\d{1,2})", near))
        if near_dates:
            dt_m = near_dates[-1]
    if not dt_m:
        dt_m = re.search(r"日期\s*[:：]?\s*(202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2}|1[01]\d[-/\.]\d{1,2}[-/\.]\d{1,2})", clean)
    if not dt_m:
        dt_m = re.search(r"(202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2})", clean)
    dt = normalize_date(dt_m.group(1)) if dt_m else tw_today_str()

    # 嚴格閘門：B 與 C 兩者缺一不可，且須通過合理區間與恆等式防呆（攔截民國年份 115 等雜訊）
    if not is_valid_bc(inc_b, cap_c, face, nav):
        # 華南永昌等無 (A)/(B)/(C) 前綴之純標籤備援（嚴格要求同時命中面額/B/C/淨值且滿足 A+B+C=NAV ±0.25）
        pf = find_num([rf"(?:基本面額|發行面額){note_pat}\s*[:：]?\s*(\d+(?:\.\d+)?)"])
        pb = find_num([rf"收益平準金{note_pat}\s*[:：]?\s*(-?\d+(?:\.\d+)?)(?![0-9/年\-\.日%])"])
        pc = find_num([rf"資本(?:損益)?平準金{note_pat}\s*[:：]?\s*(-?\d+(?:\.\d+)?)(?![0-9/年\-\.日%])"])
        pn = find_num([rf"(?:基金淨值|每單位淨值|淨值){note_pat}\s*[:：]?\s*(\d+(?:\.\d+)?)"])
        if (
            pf is not None and pb is not None and pc is not None and pn is not None
            and abs((pf + pb + pc) - pn) <= 0.25
            and is_valid_bc(pb, pc, pf, pn)
        ):
            # 華南永昌等頁面頂端有成立日與即時更新時間，優先取「基本面額」前方緊鄰之淨值交易日
            m_face = re.search(r"(?:基本面額|發行面額)", clean)
            near_dt = None
            if m_face:
                pre_txt = clean[max(0, m_face.start() - 180): m_face.start()]
                pre_dts = list(re.finditer(r"(202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2})", pre_txt))
                if pre_dts:
                    near_dt = normalize_date(pre_dts[-1].group(1))
            if near_dt:
                best_dt = near_dt
            else:
                today_iso = tw_today_str()
                cand_dts = []
                for m_d in re.finditer(r"(202[4-9][-/\.]\d{1,2}[-/\.]\d{1,2})", clean):
                    iso = normalize_date(m_d.group(1))
                    if iso <= today_iso:
                        cand_dts.append(iso)
                best_dt = max(cand_dts) if cand_dts else dt
            return (pf, pb, pc, pn, best_dt)
        return None
    if nav is None and face is not None:
        nav = round(face + inc_b + cap_c, 4)
    return (face, inc_b, cap_c, nav, dt)


def extract_comp_from_html(html: str) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    """針對直接內嵌淨值組成資料的官網 HTML（富邦 showPopup、第一金 Rep_fund_undis_gain、永豐 btn_check data-value、兆豐 data-inc）。"""
    if not html:
        return None
    # 1. 富邦投信 Nav.aspx: onclick showPopup(...)
    if "showPopup" in html:
        m = re.search(
            r'''showPopup\(\s*['"]([^'"]+)['"]\s*,\s*['"](-?\d+(?:\.\d+)?)['"]\s*,\s*['"](-?\d+(?:\.\d+)?)['"]\s*,\s*['"](-?\d+(?:\.\d+)?)['"]\s*,\s*['"](-?\d+(?:\.\d+)?)['"]\s*\)''',
            html,
        )
        if m:
            dt = normalize_date(m.group(1))
            face = parse_float(m.group(2))
            inc_b = parse_float(m.group(3))
            cap_c = parse_float(m.group(4))
            nav = parse_float(m.group(5))
            if inc_b is not None and cap_c is not None:
                if face is None or nav is None or abs((face + inc_b + cap_c) - nav) <= 0.25:
                    return (face, inc_b, cap_c, nav, dt)

    # 2. 第一金投信 FundDetail.aspx: 內嵌每日淨值組成 JSON（由舊到新排序，取最新有效筆）
    if "Rep_fund_undis_gain" in html:
        hits = re.findall(r'\{[^{}]*"Rep_fund_undis_gain"[^{}]*\}', html)
        for raw_obj in reversed(hits):
            try:
                obj = json.loads(raw_obj)
            except Exception:
                continue
            face = parse_float(obj.get("Rep_fund_unit_amt"))
            inc_b = parse_float(obj.get("Rep_fund_undis_gain"))
            cap_c = parse_float(obj.get("Rep_fund_gain"))
            nav = parse_float(obj.get("FDB04"))
            dt_raw = obj.get("FDB03")
            if face is not None and face > 0 and inc_b is not None and cap_c is not None:
                if nav is None or abs((face + inc_b + cap_c) - nav) <= 0.25:
                    return (face, inc_b, cap_c, nav, normalize_date(dt_raw))

    # 3. 永豐投信 sitcFundUnitTrend: a.btn_check[data-value] URL-encoded JSON
    if "btn_check" in html and "data-value=" in html:
        import urllib.parse
        m_sp = re.search(
            r'<td>\s*(202[4-9]/\d{1,2}/\d{1,2})\s*</td>\s*<td>\s*(\d+(?:\.\d+)?)\s*</td>\s*<td>\s*<a[^>]*class=["\'][^"\']*btn_check[^"\']*["\'][^>]*data-value=["\']([^"\']+)["\']',
            html,
            re.IGNORECASE | re.DOTALL,
        )
        if m_sp:
            try:
                dt = normalize_date(m_sp.group(1))
                nav = parse_float(m_sp.group(2))
                arr = json.loads(urllib.parse.unquote(m_sp.group(3)))
                if isinstance(arr, list):
                    face = inc_b = cap_c = None
                    split_int = split_div = None
                    for row in arr:
                        if not isinstance(row, dict):
                            continue
                        it_code = str(row.get("item") or "").strip().upper()
                        it_name = str(row.get("item_name") or "")
                        val = parse_float(row.get("price"))
                        if val is None:
                            continue
                        if it_code == "A" or "面額" in it_name:
                            face = val
                        elif "利息淨收入" in it_name:
                            split_int = val
                        elif "股利淨收入" in it_name:
                            split_div = val
                        elif it_code == "B" or "收益平準金" in it_name:
                            inc_b = val
                        elif it_code == "C" or "資本" in it_name:
                            cap_c = val
                    if inc_b is None and (split_int is not None or split_div is not None):
                        inc_b = round((split_int or 0.0) + (split_div or 0.0), 4)
                    if inc_b is not None and cap_c is not None:
                        if face is None or nav is None or abs((face + inc_b + cap_c) - nav) <= 0.25:
                            return (face, inc_b, cap_c, nav, dt)
            except Exception:
                pass

    # 4. 兆豐投信 trade_comparison_charts2.aspx: a[data-ini][data-inc][data-cap]
    if "data-inc=" in html and "data-cap=" in html:
        for m_mg in re.finditer(r'<a\b[^>]*data-inc=["\']([^"\']+)["\'][^>]*>', html, re.IGNORECASE):
            tag = m_mg.group(0)
            def _attr(nm: str) -> Optional[str]:
                mm = re.search(rf'{nm}=["\']([^"\']+)["\']', tag, re.IGNORECASE)
                return mm.group(1) if mm else None
            inc_b = parse_float(_attr("data-inc"))
            cap_c = parse_float(_attr("data-cap"))
            face = parse_float(_attr("data-ini"))
            nav = parse_float(_attr("data-nav"))
            dt_raw = _attr("data-dt")
            if inc_b is not None and cap_c is not None and face is not None and face > 0:
                if nav is None or abs((face + inc_b + cap_c) - nav) <= 0.25:
                    return (face, inc_b, cap_c, nav, normalize_date(dt_raw))

    # 5. 貝萊德投信 nav-component-table JSON API: {"aaData": [[{"display":"2026年12月29日","raw":20261229},"10.0000","0.2190","-0.3847","9.8343"], ...]}
    if '"aaData"' in html:
        try:
            br_obj = json.loads(html.lstrip("\ufeff").strip())
            aa = br_obj.get("aaData") if isinstance(br_obj, dict) else None
            if isinstance(aa, list):
                for row in aa[:5]:
                    if isinstance(row, list) and len(row) >= 5:
                        dt_cell = row[0]
                        dt_raw = dt_cell.get("raw") or dt_cell.get("display") if isinstance(dt_cell, dict) else dt_cell
                        face = parse_float(row[1])
                        inc_b = parse_float(row[2])
                        cap_c = parse_float(row[3])
                        nav = parse_float(row[4])
                        if face is not None and face > 0 and inc_b is not None and cap_c is not None:
                            if nav is None or abs((face + inc_b + cap_c) - nav) <= 0.25:
                                return (face, inc_b, cap_c, nav, normalize_date(dt_raw))
        except Exception:
            pass

    return None


_ETF_CODE_RE = re.compile(r"\b(00\d{2,4}[A-Z]?)\b")


def _dict_mentions_code(d: Dict[str, Any]) -> Optional[str]:
    for k, v in d.items():
        if isinstance(v, str) and len(v) <= 40:
            m = _ETF_CODE_RE.search(v.upper())
            if m:
                return m.group(1)
    return None


def scan_json_for_comp(
    obj: Any,
    target_code: Optional[str] = None,
    ref_nav: Optional[float] = None,
) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    tc = str(target_code or "").strip().upper() or None
    if isinstance(obj, list):
        # 若清單為多檔 ETF（含代號欄位），先精準鎖定目標代號，杜絕跨標的錯抓（如群益全抓到 00919）
        if tc:
            matched_items = [it for it in obj if isinstance(it, dict) and _dict_mentions_code(it) == tc]
            if matched_items:
                for item in matched_items[:10]:
                    found = scan_json_for_comp(item, target_code=tc, ref_nav=ref_nav)
                    if found:
                        return found
                return None
            # 若清單明確標註了其他 ETF 代號但完全沒有目標代號，直接拒絕該清單
            any_other_code = any(isinstance(it, dict) and _dict_mentions_code(it) is not None for it in obj[:15])
            if any_other_code:
                return None
        for item in obj[:12]:
            found = scan_json_for_comp(item, target_code=tc, ref_nav=ref_nav)
            if found:
                return found
        return None
    if not isinstance(obj, dict):
        return None

    # 單筆物件若明確標註了別檔 ETF 代號，直接略過
    if tc:
        obj_code = _dict_mentions_code(obj)
        if obj_code and obj_code != tc:
            return None

    # 國泰投信 GetHistoryNavData JSON: {"result": {"navAndPriceDataList": [{"date": "2026/12/30", "initUnit": 15.0, "incomeEqualization": 0.28, "capital": 18.01, "unitNav": 33.29, ...}]}}
    if isinstance(obj.get("navAndPriceDataList"), list) and obj["navAndPriceDataList"]:
        c_rows = [r for r in obj["navAndPriceDataList"] if isinstance(r, dict) and r.get("date") and r.get("incomeEqualization") is not None and r.get("capital") is not None]
        c_rows.sort(key=lambda x: normalize_date(x.get("date")), reverse=True)
        for row in c_rows[:5]:
            f_v = parse_float(row.get("initUnit"))
            b_v = parse_float(row.get("incomeEqualization"))
            c_v = parse_float(row.get("capital"))
            n_v = parse_float(row.get("unitNav") if row.get("unitNav") is not None else row.get("nav"))
            if n_v is None and f_v is not None and b_v is not None and c_v is not None:
                n_v = round(f_v + b_v + c_v, 4)
            if is_valid_bc(b_v, c_v, f_v, n_v, code=tc, ref_nav=ref_nav):
                if f_v is None or n_v is None or abs((f_v + b_v + c_v) - n_v) <= 0.25:
                    return (f_v, b_v, c_v, n_v, normalize_date(row.get("date")))

    # 施羅德投信 getEtfNavComposition JSON: {"data": [{"valuationDate": "...", "principalPerUnit": ..., "incomeEqualisationPerUnit": ..., "gainLossEqualisationPerUnit": ..., "navPerUnit": ...}, ...]} (遞增排序，取最新日期)
    if isinstance(obj.get("data"), list) and obj["data"] and isinstance(obj["data"][0], dict) and "incomeEqualisationPerUnit" in obj["data"][0]:
        sorted_rows = sorted(
            [r for r in obj["data"] if isinstance(r, dict) and r.get("valuationDate")],
            key=lambda x: str(x.get("valuationDate") or ""),
            reverse=True,
        )
        for row in sorted_rows[:5]:
            f_v = parse_float(row.get("principalPerUnit"))
            b_v = parse_float(row.get("incomeEqualisationPerUnit"))
            c_v = parse_float(row.get("gainLossEqualisationPerUnit"))
            n_v = parse_float(row.get("navPerUnit"))
            if is_valid_bc(b_v, c_v, f_v, n_v, code=tc, ref_nav=ref_nav):
                if f_v is None or n_v is None or abs((f_v + b_v + c_v) - n_v) <= 0.25:
                    return (f_v, b_v, c_v, n_v, normalize_date(row.get("valuationDate")))

    # 若來源明確標記該檔無淨值組成資料（如群益 isNavPart == 0），直接略過避免寫入假 0/0
    if obj.get("isNavPart") == 0 or str(obj.get("isNavPart")).strip() == "0":
        return None

    inc_b = None
    cap_c = None
    face = None
    nav = None
    dt_raw = None
    split_int = None
    split_div = None
    # 優先讀取 *Str 欄位（修復安聯 GetNavDetail 數值欄位 CIncomeEqualization 誤植為 CLoseEqualization 之官網 API 缺陷）
    b_from_str = False
    c_from_str = False

    for k, v in obj.items():
        kl = str(k).lower()
        if kl == "cincomeequalizationstr":
            val = parse_float(v)
            if val is not None and abs(val) <= 200:
                inc_b = val
                b_from_str = True
        elif kl == "closeequalizationstr":
            val = parse_float(v)
            if val is not None and abs(val) <= 500:
                cap_c = val
                c_from_str = True
        elif kl in ("candis", "navb") or any(tok in kl for tok in ("incomeequal", "incomebuf", "revequal", "fundundisgain", "eqincome", "rep_fund_undis_gain", "收益平準")):
            if b_from_str:
                continue
            val = parse_float(v)
            if val is not None and abs(val) <= 200:
                inc_b = val
        elif any(tok in kl for tok in ("interestnet", "intincome", "利息淨收入")):
            val = parse_float(v)
            if val is not None and abs(val) <= 200:
                split_int = val
        elif any(tok in kl for tok in ("dividendnet", "divincome", "股利淨收入")):
            val = parse_float(v)
            if val is not None and abs(val) <= 200:
                split_div = val
        elif kl in ("gain", "capital", "capitalgain", "navc") or any(tok in kl for tok in ("capitalequal", "capbuf", "capequal", "eqcapital", "loseequal", "gainlossequal", "rep_fund_gain", "資本損益平準", "資本平準")):
            if c_from_str:
                continue
            val = parse_float(v)
            if val is not None and abs(val) <= 500:
                cap_c = val
        elif kl in ("cunitamt", "cunitamtstr", "nava", "initunit", "principalperunit") or any(tok in kl for tok in ("facevalue", "parvalue", "parval", "fundunitamt", "rep_fund_unit_amt", "basicface", "基本面額", "面額")):
            val = parse_float(v)
            if val is not None and 1 <= val <= 500:
                face = val
        elif kl in ("nav", "cnav", "cnavstr", "netvalue", "unitnav", "fundnav", "netassetvalue", "navperunit", "fdb04", "淨值"):
            val = parse_float(v)
            if val is not None and 1 <= val <= 5000:
                nav = val
        elif any(tok in kl for tok in ("navdate", "tradedate", "valuationdate", "cdate", "cdatadt", "datestr", "fdb03", "date", "日期")) and isinstance(v, str):
            if re.search(r"202[4-9]", v):
                dt_raw = v

    if inc_b is None and (split_int is not None or split_div is not None):
        inc_b = round((split_int or 0.0) + (split_div or 0.0), 4)
    # 會計恆等式推算：當 API 僅提供 A(面額) + B(收益平準金) + C(資本損益平準金) 而未附獨立 nav 鍵（如野村、安聯部分標的）時自動補算 NAV
    if nav is None and face is not None and inc_b is not None and cap_c is not None:
        derived_nav = round(face + inc_b + cap_c, 4)
        if derived_nav > 0:
            nav = derived_nav

    # v5.0 嚴格要求 JSON 同時具備 B 與 C，且通過三層防呆驗證（含 ref_nav ±15% 與 A+B+C=NAV 交叉比對）
    if is_valid_bc(inc_b, cap_c, face, nav, code=tc, ref_nav=ref_nav):
        if face is None or nav is None or abs((face + inc_b + cap_c) - nav) <= 0.25:
            return (face, inc_b, cap_c, nav, normalize_date(dt_raw))

    for v in obj.values():
        if isinstance(v, (dict, list)):
            found = scan_json_for_comp(v, target_code=tc, ref_nav=ref_nav)
            if found:
                return found
    return None


def parse_single_page(pg: Any) -> Tuple[Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]], str]:
    try:
        html_res = extract_comp_from_html(pg.content())
        if html_res:
            return html_res, ""
    except Exception:
        pass

    try:
        dom_res = pg.evaluate(DOM_TABLE_EXTRACTOR_JS)
        if dom_res and dom_res.get("b") is not None and dom_res.get("c") is not None:
            f_v = parse_float(dom_res.get("face"))
            b_v = parse_float(dom_res.get("b"))
            c_v = parse_float(dom_res.get("c"))
            n_v = parse_float(dom_res.get("nav"))
            if b_v is not None and c_v is not None and abs(b_v) <= 200 and abs(c_v) <= 500:
                if n_v is None and f_v is not None:
                    derived_n = round(f_v + b_v + c_v, 4)
                    if derived_n > 0:
                        n_v = derived_n
                if f_v is None or n_v is None or abs((f_v + b_v + c_v) - n_v) <= 0.25:
                    return (
                        f_v,
                        b_v,
                        c_v,
                        n_v,
                        normalize_date(dom_res.get("date")),
                    ), ""
    except Exception:
        pass

    body_text = ""
    try:
        body_text = pg.inner_text("body")
        parsed = extract_comp_from_text(body_text)
        if parsed:
            return parsed, ""
    except Exception:
        pass
    return None, body_text



def fetch_http_fallback(url: str, code: str, name: str, timeout: int = 20) -> Optional[Dict[str, Any]]:
    """SSR 頁面（如元大理財網、國泰 ETF 詳情頁、第一金、永豐）直連 HTTP 備援，繞過無頭瀏覽器指紋阻擋。"""
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
    }
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            raw = resp.read().decode("utf-8-sig", errors="ignore")
        if "access denied" in raw.lower()[:600]:
            return None
        parsed = extract_comp_from_html(raw)
        if not parsed:
            text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", raw)
            text = re.sub(r"(?s)<[^>]+>", " ", text)
            text = re.sub(r"&nbsp;", " ", text)
            parsed = extract_comp_from_text(text)
        if not parsed:
            return None
        face, inc_b, cap_c, nav, dt = parsed
        if inc_b is None or cap_c is None:
            return None
        if face is not None and nav is not None and abs((face + inc_b + cap_c) - nav) > 0.25:
            return None
        return {
            "code": code,
            "name": name,
            "date": dt,
            "nav": round(nav, 4) if nav is not None else None,
            "face": round(face, 4) if face is not None else None,
            "incomeBuf": round(inc_b, 4) if inc_b is not None else None,
            "capBuf": round(cap_c, 4) if cap_c is not None else None,
        }
    except Exception:
        return None

def scrape_target_with_playwright(
    context: Any,
    page: Any,
    code: str,
    name: str,
    url: str,
    click_texts: List[str],
    click_selectors: List[str],
    wait_text: str = "",
    click_steps: Optional[List[List[str]]] = None,
    step_wait_ms: int = 2000,
    goto_timeout_ms: int = 30000,
) -> Tuple[Optional[Dict[str, Any]], str]:
    ref_nv = get_ref_nav(code)
    intercepted: List[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]] = []
    diag_stats = {"json_cnt": 0, "status": 0}

    def handle_response(resp: Any) -> None:
        try:
            if resp.status != 200:
                return
            ct = (resp.headers or {}).get("content-type", "").lower()
            is_json_ct = "json" in ct
            payload = None
            if is_json_ct:
                payload = resp.json()
            elif "text/plain" in ct or "javascript" in ct:
                txt = (resp.text() or "").strip()
                if txt.startswith(("{", "[")) and len(txt) <= 2_000_000:
                    payload = json.loads(txt)
            if payload is None:
                return
            diag_stats["json_cnt"] += 1
            found = scan_json_for_comp(payload, target_code=code, ref_nav=ref_nv)
            if found:
                intercepted.append(found)
        except Exception:
            pass

    page.on("response", handle_response)
    extra_pages: List[Any] = []
    try:
        for attempt in range(2):
            page.goto(url, wait_until="domcontentloaded", timeout=goto_timeout_ms)
            try:
                page.wait_for_load_state("networkidle", timeout=6000)
            except Exception:
                pass
            title_check = (page.title() or "").lower()
            if "access denied" in title_check and attempt == 0:
                page.wait_for_timeout(2500)
                continue
            break

        if wait_text:
            try:
                page.wait_for_selector(f"text={wait_text}", timeout=7000)
            except Exception:
                pass
        page.wait_for_timeout(1200)

        # 自動關閉外商／新版投信頁面的免責聲明或 Cookie 同意彈窗（安聯、摩根、施羅德、聯博）
        if any(dom in url for dom in ("allianzgi.com.tw", "jpmorgan.com", "schroders.com", "abfunds.com.tw")):
            for c_sel in (
                "button:has-text('全部接受')",
                "button:has-text('確認')",
                "button:has-text('確定')",
                "button:has-text('同意')",
                "button:has-text('接受')",
                "button:has-text('我知道了')",
                "button:has-text('個人投資人')",
            ):
                try:
                    c_loc = page.locator(c_sel).first
                    if c_loc.is_visible(timeout=500):
                        c_loc.click(timeout=1500)
                        page.wait_for_timeout(700)
                except Exception:
                    continue
            if "schroders.com" in url:
                page.wait_for_timeout(2800)

        before_pages = len(context.pages)

        # 富蘭克林華美商品總覽頁自動點進對應代號明細頁
        if "ftft.com.tw/etf/product/" in url and "details" not in url:
            try:
                card_loc = page.locator(f"a:has-text('{code}')").first
                if card_loc.is_visible(timeout=2500):
                    card_loc.click(timeout=3000)
                    page.wait_for_load_state("domcontentloaded", timeout=10000)
                    page.wait_for_timeout(2000)
            except Exception:
                pass

        # 兆豐投信 trade_comparison_charts2.aspx：通過條款頁（若有）並依 #fund=<val> 切換標的後點擊查詢
        if "megafunds.com.tw" in url and "trade_comparison_charts2.aspx" in url:
            try:
                if "terms" in (page.url or "").lower():
                    cb = page.locator("input[type='checkbox']").first
                    if cb.is_visible(timeout=2000):
                        cb.check(force=True)
                    page.locator("a[onclick*='checkCheckbox']").first.click(timeout=3000)
                    page.wait_for_timeout(2000)
                    page.goto(url.split("#")[0], wait_until="domcontentloaded", timeout=goto_timeout_ms)
                    page.wait_for_timeout(1200)
                m_fund = re.search(r"#fund=(\d+)", url)
                if m_fund:
                    page.select_option("#fund_id", value=m_fund.group(1))
                    page.locator("#button1").first.click(timeout=4000)
                    try:
                        page.wait_for_load_state("domcontentloaded", timeout=10000)
                    except Exception:
                        pass
                    page.wait_for_timeout(2200)
            except Exception:
                pass

        # 群益 SPA 頁面防錯位：僅於目前標題未含目標代號時才從下拉選單切換
        if "capitalfund.com.tw" in url and code not in (page.title() or ""):
            try:
                sels = page.locator("select")
                for si in range(min(3, sels.count())):
                    s_el = sels.nth(si)
                    opts = s_el.locator("option").all_inner_texts()
                    hit_opt = next((o for o in opts if code in o), None)
                    if hit_opt:
                        s_el.select_option(label=hit_opt)
                        page.wait_for_timeout(1500)
                        break
            except Exception:
                pass

        for step_group in (click_steps or []):
            for sel in step_group:
                try:
                    use_last_vis = sel.startswith("LAST_VIS:")
                    use_last = sel.startswith("LAST:")
                    if use_last_vis:
                        actual_sel = sel[9:]
                        loc = page.locator(f"{actual_sel} >> visible=true").last
                    elif use_last:
                        actual_sel = sel[5:]
                        loc = page.locator(actual_sel).last
                    else:
                        actual_sel = sel
                        loc = page.locator(actual_sel).first
                    if loc.is_visible(timeout=2500):
                        loc.click(timeout=3500)
                        page.wait_for_timeout(step_wait_ms)
                        break
                except Exception:
                    continue

        for sel in click_selectors:
            try:
                loc = page.locator(sel).first
                if loc.is_visible(timeout=2000):
                    loc.click(timeout=2500)
                    page.wait_for_timeout(1200)
                    break
            except Exception:
                continue

        for kw in click_texts:
            for tag_sel in (
                f"button:has-text('{kw}')",
                f"a:has-text('{kw}')",
                f"[role='tab']:has-text('{kw}')",
            ):
                try:
                    loc = page.locator(tag_sel).first
                    if loc.is_visible(timeout=1200):
                        loc.click(timeout=2000)
                        page.wait_for_timeout(1400)
                        break
                except Exception:
                    continue

        if len(context.pages) > before_pages:
            extra_pages = context.pages[before_pages:]

        parsed: Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]] = None
        valid_intercepted = [x for x in intercepted if x[1] is not None and x[2] is not None]
        if valid_intercepted:
            parsed = valid_intercepted[-1]

        if not parsed and extra_pages:
            for ep in extra_pages:
                try:
                    ep.wait_for_load_state("domcontentloaded", timeout=6000)
                    ep.wait_for_timeout(1000)
                    p_res, _ = parse_single_page(ep)
                    if p_res:
                        parsed = p_res
                        break
                except Exception:
                    continue

        body_text = ""
        if not parsed:
            parsed, body_text = parse_single_page(page)

        if not parsed:
            try:
                title = (page.title() or "")[:40]
                has_b = "收益平準金" in body_text
                has_c = ("資本平準金" in body_text) or ("資本損益平準金" in body_text)
                dbg = f"title={title!r}, hasB={has_b}, hasC={has_c}"
            except Exception:
                dbg = "debug unavailable"
            return None, dbg

        face, inc_b, cap_c, nav, dt = parsed
        return {
            "code": code,
            "name": name,
            "date": dt,
            "nav": round(nav, 4) if nav is not None else None,
            "face": round(face, 4) if face is not None else None,
            "incomeBuf": round(inc_b, 4) if inc_b is not None else None,
            "capBuf": round(cap_c, 4) if cap_c is not None else None,
        }, ""
    finally:
        for ep in extra_pages:
            try:
                ep.close()
            except Exception:
                pass
        try:
            page.remove_listener("response", handle_response)
        except Exception:
            pass


def sanitize_existing_db(db: Dict[str, Any]) -> int:
    """自動清理既有資料庫中誤抓的異常數值、補算缺失之 A+B+C=NAV、並移除無效空殼紀錄。"""
    cleaned = 0
    items = db.get("items") or {}
    ghost_codes: List[str] = []
    for code, it in list(items.items()):
        if not isinstance(it, dict):
            continue
        nav = parse_float(it.get("nav"))
        face = parse_float(it.get("face"))
        b = parse_float(it.get("incomeBuf"))
        c = parse_float(it.get("capBuf"))
        if b is not None and (not (-10.0 <= b < 10.0) or (nav is not None and nav > 0 and abs(b) >= nav * 0.5)):
            print(f"[CLEAN] {code} 移除既有異常收益平準金 B={b}（疑似誤抓年份/面額/基金名稱數字）")
            it["incomeBuf"] = None
            b = None
            cleaned += 1
        # 若有完整 A/B/C 但缺 nav，以會計恆等式 A+B+C 補齊並與 ref_nav 交叉比對
        if nav is None and face is not None and face > 0 and b is not None and c is not None:
            calc_nav = round(face + b + c, 4)
            ref_nv = get_ref_nav(code)
            if calc_nav > 0 and (ref_nv is None or abs(calc_nav - ref_nv) / ref_nv <= 0.15):
                print(f"[FIX-NAV] {code} 以恆等式 A({face})+B({b})+C({c}) 補算淨值 NAV={calc_nav}")
                it["nav"] = calc_nav
                nav = calc_nav
                cleaned += 1
        # 若 nav / face / capBuf 三者皆空，屬官網無收益平準金之殘留空殼假紀錄，移除以免前端誤亮紅燈
        if nav is None and face is None and c is None:
            ghost_codes.append(code)
            continue
        hist = it.get("history")
        if isinstance(hist, dict):
            for ym, h in hist.items():
                if not isinstance(h, dict):
                    continue
                hnav = parse_float(h.get("nav"))
                hface = parse_float(h.get("face"))
                hb = parse_float(h.get("incomeBuf"))
                hc = parse_float(h.get("capBuf"))
                hsrc = str(h.get("source") or "")
                is_bad_cathay = ("cathay_backfill" in hsrc and hc is None and hnav is None)
                if is_bad_cathay or (hb is not None and (not (-10.0 <= hb < 10.0) or (hnav is not None and hnav > 0 and abs(hb) >= hnav * 0.5))):
                    print(f"[CLEAN] {code} {ym} 移除異常歷史平準金 B={hb} ({hsrc})")
                    h["incomeBuf"] = None
                    hb = None
                    cleaned += 1
                if hnav is None and hface is not None and hface > 0 and hb is not None and hc is not None:
                    hcalc = round(hface + hb + hc, 4)
                    if hcalc > 0:
                        h["nav"] = hcalc
                        cleaned += 1
    for gc in ghost_codes:
        print(f"[CLEAN-GHOST] {gc} 移除官網無收益平準金之殘留空殼紀錄 (nav/face/capBuf 皆空)")
        items.pop(gc, None)
        cleaned += 1
    return cleaned


DEFAULT_DELISTED_ETFS: Dict[str, Dict[str, str]] = {
    "00986B": {"date": "2026-12-18", "name": "FT金融債10+", "provider": "ftft", "note": "終止櫃檯買賣／下櫃清算"},
    "00790B": {"date": "2025-04-16", "name": "復華次順位金融債", "provider": "fhtrust", "note": "終止櫃檯買賣／下櫃清算"},
}


def load_existing_db(path: str) -> Dict[str, Any]:
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and isinstance(data.get("items"), dict):
                data.setdefault("providers", {})
                dl = data.setdefault("delisted", {})
                if isinstance(dl, dict):
                    for k, v in DEFAULT_DELISTED_ETFS.items():
                        dl.setdefault(k, dict(v))
                sanitize_existing_db(data)
                return data
        except Exception as exc:
            print(f"[WARN] 讀取既有 {path} 失敗，將建立新結構：{exc}")
    return {
        "version": "1.1",
        "stage": "Stage 1 (9 大投信 · Playwright v3.0)",
        "updatedAt": tw_today_str(),
        "delisted": {k: dict(v) for k, v in DEFAULT_DELISTED_ETFS.items()},
        "providers": {},
        "items": {},
    }


def merge_item(db: Dict[str, Any], row: Dict[str, Any]) -> bool:
    code = str(row["code"]).strip().upper()
    src_tag = str(row.get("source") or "playwright_official")
    if src_tag != "manual_cli":
        nav_v = parse_float(row.get("nav"))
        face_v = parse_float(row.get("face"))
        inc_b_v = parse_float(row.get("incomeBuf"))
        cap_c_v = parse_float(row.get("capBuf"))
        # 若缺少 nav 但有完整 A+B+C，自動以會計恆等式推算 nav 並納入 Layer 1/2 驗證
        if nav_v is None and face_v is not None and face_v > 0 and inc_b_v is not None and cap_c_v is not None:
            calc_nv = round(face_v + inc_b_v + cap_c_v, 4)
            if calc_nv > 0:
                nav_v = calc_nv
                row = dict(row)
                row["nav"] = calc_nv
        # 禁止寫入 nav/face/capBuf 皆空之無效空殼紀錄
        if nav_v is None and face_v is None and cap_c_v is None:
            print(f"   [SKIP-GHOST] {code} 缺少有效 nav/face/capBuf（疑似無收益平準金），拒絕寫入空殼")
            return False
        ref_nv = get_ref_nav(code)
        # Layer 1：即使缺少 C（如統一投信誤抓代號 757），只要 NAV 偏離真實淨值 > ±15% 或 face <= 0 一律拒絕寫入
        if ref_nv is not None and ref_nv > 0 and nav_v is not None and nav_v > 0 and abs(nav_v - ref_nv) / ref_nv > 0.15:
            print(f"   [SKIP-L1] {code} 淨值異常 (抓到 {nav_v} vs 官方基準 {ref_nv}，偏差 >15%)，拒絕寫入")
            return False
        if face_v is not None and face_v <= 0:
            print(f"   [SKIP-L2] {code} 面額異常 (face={face_v} <= 0)，拒絕寫入")
            return False
        if inc_b_v is not None and cap_c_v is not None:
            if not is_valid_bc(inc_b_v, cap_c_v, face_v, nav_v, code=code, ref_nav=ref_nv):
                print(f"   [SKIP-L2] {code} 數值未通過三層防呆驗證 (NAV={nav_v}, A={face_v}, B={inc_b_v}, C={cap_c_v}, ref={ref_nv})，拒絕寫入")
                return False
        elif inc_b_v is not None:
            chk_nv = ref_nv if (ref_nv is not None and ref_nv > 0) else nav_v
            if not (-10.0 <= inc_b_v < 10.0) or (chk_nv is not None and chk_nv > 0 and abs(inc_b_v) > chk_nv * 0.5):
                print(f"   [SKIP-L2] {code} 收益平準金異常 (B={inc_b_v}, ref={ref_nv})，拒絕寫入")
                return False
        # Layer 3：不配息 ETF 隔離自動抓到的收益平準金 B
        if is_no_div_etf(code, str(row.get("name") or "")) and row.get("incomeBuf") is not None:
            row = dict(row)
            row["incomeBuf"] = None
    prev = db["items"].get(code, {})
    history = dict(prev.get("history") or {})
    dt = normalize_date(row.get("date"))
    ym = dt[:7]

    merged = {
        "code": code,
        "name": row.get("name") or prev.get("name") or "",
        "provider": row.get("provider") or prev.get("provider") or "manual",
        "providerName": row.get("providerName") or prev.get("providerName") or "手動更新",
        "date": dt,
        "nav": row["nav"] if row.get("nav") is not None else prev.get("nav"),
        "face": row["face"] if row.get("face") is not None else prev.get("face"),
        "incomeBuf": row["incomeBuf"] if row.get("incomeBuf") is not None else prev.get("incomeBuf"),
        "capBuf": row["capBuf"] if row.get("capBuf") is not None else prev.get("capBuf"),
        "source": row.get("source") or "playwright_official",
        "history": history,
    }
    if prev.get("delisted"):
        merged["delisted"] = True
        if prev.get("delistedDate"):
            merged["delistedDate"] = prev["delistedDate"]
    history[ym] = {
        "date": dt,
        "nav": merged["nav"],
        "face": merged["face"],
        "incomeBuf": merged["incomeBuf"],
        "capBuf": merged["capBuf"],
    }
    db["items"][code] = merged
    return True


def apply_manual_set(db: Dict[str, Any], spec: str) -> None:
    parts = [p.strip() for p in spec.split(",")]
    if len(parts) < 3:
        raise ValueError("manual-set 格式須為 CODE,INCOME_BUF,CAP_BUF[,FACE[,NAV[,DATE]]]")
    code = parts[0].upper()
    inc_b = parse_float(parts[1])
    cap_c = parse_float(parts[2])
    face = parse_float(parts[3]) if len(parts) > 3 and parts[3] else None
    nav = parse_float(parts[4]) if len(parts) > 4 and parts[4] else None
    dt = normalize_date(parts[5]) if len(parts) > 5 and parts[5] else tw_today_str()
    merge_item(db, {
        "code": code,
        "date": dt,
        "face": face,
        "nav": nav,
        "incomeBuf": inc_b,
        "capBuf": cap_c,
        "source": "manual_cli",
    })
    print(f"[MANUAL] 已手動更新 {code}：B={inc_b}, C={cap_c} ({dt})")




def merge_history_entry(db: Dict[str, Any], code: str, name: str, pid: str, pname: str,
                        ym: str, row_date: str, face: Optional[float],
                        inc_b: Optional[float], cap_c: Optional[float], nav: Optional[float],
                        source: str) -> bool:
    """僅寫入/更新 history[ym]（同月取較新營業日，不覆蓋較新資料或頂部即時現況）。"""
    c = str(code).strip().upper()
    ref_nv = get_ref_nav(c)
    if ref_nv is not None and ref_nv > 0 and nav is not None and nav > 0 and abs(nav - ref_nv) / ref_nv > 0.15:
        print(f"   [SKIP-HIST-L1] {c} {ym} 歷史淨值異常 (抓到 {nav} vs 官方基準 {ref_nv})，拒絕寫入 ({source})")
        return False
    if face is not None and face <= 0:
        print(f"   [SKIP-HIST-L2] {c} {ym} 歷史面額異常 (face={face})，拒絕寫入 ({source})")
        return False
    chk_nv = ref_nv if (ref_nv is not None and ref_nv > 0) else nav
    if inc_b is not None and (not (-10.0 <= inc_b < 10.0) or (chk_nv is not None and chk_nv > 0 and abs(inc_b) > chk_nv * 0.5)):
        print(f"   [SKIP-HIST-L2] {c} {ym} 歷史收益平準金 B={inc_b} 未通過防呆驗證，拒絕寫入 ({source})")
        return False
    if inc_b is not None and cap_c is not None and not is_valid_bc(inc_b, cap_c, face, nav, code=c, ref_nav=ref_nv):
        print(f"   [SKIP-HIST-L2] {c} {ym} 歷史淨值組成 (NAV={nav}, A={face}, B={inc_b}, C={cap_c}) 未通過三層防呆，拒絕寫入 ({source})")
        return False
    if is_no_div_etf(c, name):
        inc_b = None
    if "backfill" in str(source) and (cap_c is None and nav is None):
        print(f"   [SKIP-HIST] {c} {ym} 回補缺少資本平準金 C 與淨值，疑似誤抓雜訊 (B={inc_b})，拒絕寫入")
        return False
    if c not in db["items"]:
        db["items"][c] = {
            "code": c, "name": name, "provider": pid, "providerName": pname,
            "date": row_date, "nav": nav, "face": face,
            "incomeBuf": inc_b, "capBuf": cap_c,
            "source": source, "history": {},
        }
    item = db["items"][c]
    history = item.setdefault("history", {})
    prev = history.get(ym)
    if prev and prev.get("date", "") >= row_date and (prev.get("incomeBuf") is not None or prev.get("capBuf") is not None):
        return False
    history[ym] = {
        "date": row_date,
        "nav": round(nav, 4) if nav is not None else None,
        "face": round(face, 4) if face is not None else None,
        "incomeBuf": round(inc_b, 4) if inc_b is not None else None,
        "capBuf": round(cap_c, 4) if cap_c is not None else None,
        "source": source,
    }
    return True


def target_half_year_months(start_year: int = 2021) -> List[Tuple[int, int, str]]:
    """回傳從 start_year 至當前已結束的半年/年底清單 (year, month, 'YYYY-MM')，由新到舊。"""
    now = datetime.datetime.now(TW_TZ)
    res: List[Tuple[int, int, str]] = []
    for yr in range(now.year, start_year - 1, -1):
        for mo in (12, 6):
            if yr == now.year and mo > now.month:
                continue
            # 尚未過完的當月只在月底附近才抓，歷史月底一律收錄
            res.append((yr, mo, f"{yr:04d}-{mo:02d}"))
    return res


def extract_month_end_from_rows(rows: List[List[str]], target_ym: str) -> Optional[Tuple[Optional[float], Optional[float], Optional[float], Optional[float], str]]:
    """從二維表格列清單中，找出 target_ym ('YYYY-MM') 最後一個營業日的 (face, b, c, nav, date)。"""
    if not rows or len(rows) < 2:
        return None
    best = None
    best_dt = ""
    for hi in range(min(3, len(rows) - 1)):
        hdr = rows[hi]
        date_col = face_col = b_col = c_col = nav_col = -1
        for idx, h in enumerate(hdr):
            if date_col < 0 and "日期" in h:
                date_col = idx
            if face_col < 0 and re.search(r"基本面額|基金面額|發行面額|面額|\(A\)", h):
                face_col = idx
            if b_col < 0 and re.search(r"收益平準金|\(B\)", h) and "B1" not in h and "B2" not in h:
                b_col = idx
            if c_col < 0 and re.search(r"資本.*平準金|\(C\)", h):
                c_col = idx
            if nav_col < 0 and re.search(r"基金淨值|每單位淨值|淨值", h) and "組成" not in h:
                nav_col = idx
        if b_col < 0 and c_col < 0:
            continue
        for r in rows[hi + 1:]:
            if not r:
                continue
            shift = 1 if (date_col < 0 and re.search(r"202[0-9][-/\.]\d{1,2}[-/\.]\d{1,2}", r[0]) and len(r) > len(hdr)) else 0
            dt_raw = r[date_col] if date_col >= 0 and date_col < len(r) else r[0]
            m_dt = re.search(r"(202[0-9])[-/\.](\d{1,2})[-/\.](\d{1,2})", dt_raw)
            if not m_dt:
                continue
            dt_iso = f"{int(m_dt.group(1)):04d}-{int(m_dt.group(2)):02d}-{int(m_dt.group(3)):02d}"
            if not dt_iso.startswith(target_ym):
                continue
            def get_v(col: int) -> Optional[float]:
                i = col + shift
                if col < 0 or i < 0 or i >= len(r):
                    return None
                return parse_float(r[i])
            b_val = get_v(b_col)
            c_val = get_v(c_col)
            if b_val is None and c_val is None:
                continue
            if (b_val is not None and abs(b_val) > 200) or (c_val is not None and abs(c_val) > 500):
                continue
            if dt_iso >= best_dt:
                best_dt = dt_iso
                best = (get_v(face_col), b_val, c_val, get_v(nav_col), dt_iso)
    return best


def read_all_tables(page: Any) -> List[List[List[str]]]:
    try:
        return page.evaluate("""() => {
          return Array.from(document.querySelectorAll('table')).map(tbl =>
            Array.from(tbl.querySelectorAll('tr')).map(tr =>
              Array.from(tr.querySelectorAll('th, td')).map(c => (c.innerText || '').replace(/\\s+/g, ' ').trim())
            ).filter(r => r.length >= 2)
          ).filter(t => t.length >= 2);
        }""")
    except Exception:
        return []


def backfill_target_history(page: Any, pid: str, pname: str, code: str, name: str, url: str,
                            db: Dict[str, Any]) -> int:
    """針對已確認支援歷史查詢的 6 家投信，補抓歷年 H1 (06月) 與 FY (12月) 最後營業日 A/B/C。"""
    added = 0
    months = target_half_year_months(2021)

    if pid not in ("yuanta", "cathay", "fubon", "kgi", "fhtrust", "uob"):
        # 輕量探測其餘 3 家的歷史控制項（不更動資料庫）
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=25000)
            page.wait_for_timeout(1500)
            info = page.evaluate("""() => {
              const txt = document.body ? document.body.innerText : '';
              const years = Array.from(new Set((txt.match(/202[0-6]年|202[0-6]\\/0[6]|202[0-6]\\/12/g) || []))).slice(0, 8);
              const hasXlsx = /xlsx|csv|下載|匯出/i.test(txt);
              return { years, hasXlsx };
            }""")
            print(f"   [PROBE] {code} ({pname}) 歷史線索 => years={info.get('years')}, export={info.get('hasXlsx')}")
        except Exception as exc:
            print(f"   [PROBE-ERR] {code} ({pname}): {str(exc)[:60]}")
        return 0

    try:
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        try:
            page.wait_for_load_state("networkidle", timeout=8000)
        except Exception:
            pass
        page.wait_for_timeout(1600)
    except Exception as exc:
        print(f"   [BF-ERR] {code} 無法開啟：{str(exc)[:60]}")
        return 0

    # --- 1. 元大（yuantafunds.com：直接點「成立以來」或掃描各頁表格）---
    if pid == "yuanta":
        for label in ("成立以來", "3年", "2年", "1年"):
            try:
                loc = page.locator(f"button:has-text('{label}'), a:has-text('{label}'), li:has-text('{label}')").first
                if loc.is_visible(timeout=1500):
                    loc.click(timeout=2000)
                    page.wait_for_timeout(1500)
                    break
            except Exception:
                continue
        tables = read_all_tables(page)
        for yr, mo, ym in months:
            if db["items"].get(code, {}).get("history", {}).get(ym, {}).get("date", "").endswith(("-30", "-31", "-29", "-28")):
                continue
            for rows in tables:
                hit = extract_month_end_from_rows(rows, ym)
                if hit:
                    if merge_history_entry(db, code, name, pid, pname, ym, hit[4], hit[0], hit[1], hit[2], hit[3], "yuanta_backfill"):
                        added += 1
                    break
        # 亦從頁面全文補掃一次
        try:
            body_txt = page.inner_text("body")
            for yr, mo, ym in months:
                if ym in (db["items"].get(code, {}).get("history") or {}):
                    continue
                for m in re.finditer(rf"({yr:04d}[-/\.]0?{mo}[-/\.]\d{{1,2}})", body_txt):
                    snippet = body_txt[m.start(): m.start() + 260]
                    parsed = extract_comp_by_identity("收益平準金 " + snippet)
                    if parsed and parsed[4].startswith(ym):
                        if merge_history_entry(db, code, name, pid, pname, ym, parsed[4], parsed[0], parsed[1], parsed[2], parsed[3], "yuanta_backfill"):
                            added += 1
                        break
        except Exception:
            pass
        return added

    # --- 2. 國泰（cathaysite.com.tw/ETF/detail/{id}?tab=etf2：切換年份＋月份按鈕）---
    if pid == "cathay":
        for yr, mo, ym in months:
            if yr < 2022:
                continue
            if ym in (db["items"].get(code, {}).get("history") or {}) and (db["items"][code]["history"][ym].get("incomeBuf") is not None):
                continue
            try:
                y_btn = page.locator(f"button:has-text('{yr}年'), a:has-text('{yr}年'), li:has-text('{yr}年')").first
                if y_btn.is_visible(timeout=1200):
                    y_btn.click(timeout=1500)
                    page.wait_for_timeout(500)
                m_btn = page.locator(f"button:has-text('{mo}月'), a:has-text('{mo}月'), li:has-text('{mo}月')").first
                if m_btn.is_visible(timeout=1200):
                    m_btn.click(timeout=1500)
                    page.wait_for_timeout(900)
                # 展開第一列（該月最新營業日）「查看」
                v_btn = page.locator("button:has-text('查看'), a:has-text('查看')").first
                if v_btn.is_visible(timeout=1200):
                    v_btn.click(timeout=1500)
                    page.wait_for_timeout(700)
                # 優先擷取展開的對話框/表格區塊，避免誤讀標題中的數字（如「領袖50」之 50）
                scope_txt = ""
                for sel in ("[role='dialog']", ".modal", ".popup", ".el-dialog"):
                    try:
                        loc = page.locator(sel).first
                        if loc.is_visible(timeout=400):
                            scope_txt = loc.inner_text()
                            break
                    except Exception:
                        pass
                body_txt = page.inner_text("body")
                txt = scope_txt if scope_txt.strip() else body_txt
                m_hit = re.search(rf"({yr:04d}\s*/\s*0?{mo}\s*/\s*\d{{1,2}})", txt) or re.search(rf"({yr:04d}\s*/\s*0?{mo}\s*/\s*\d{{1,2}})", body_txt)
                dt_iso = normalize_date(re.sub(r"\s+", "", m_hit.group(1))) if m_hit else f"{ym}-28"
                parsed = extract_comp_from_text(txt)
                if parsed and parsed[1] is not None and parsed[2] is not None and is_valid_bc(parsed[1], parsed[2], parsed[0], parsed[3]):
                    if merge_history_entry(db, code, name, pid, pname, ym, dt_iso, parsed[0], parsed[1], parsed[2], parsed[3], "cathay_backfill"):
                        added += 1
            except Exception:
                continue
            time.sleep(0.8)
        return added

    # --- 3. 富邦（select 查詢年月 YYYY/MM + 點第一列「淨值組成」）---
    if pid == "fubon":
        for yr, mo, ym in months:
            if ym in (db["items"].get(code, {}).get("history") or {}) and (db["items"][code]["history"][ym].get("incomeBuf") is not None):
                continue
            target_label = f"{yr:04d}/{mo:02d}"
            try:
                sel = page.locator("select").first
                if not sel.is_visible(timeout=1200):
                    break
                opts = sel.locator("option").all_inner_texts()
                if not any(target_label in o for o in opts):
                    continue
                sel.select_option(label=target_label)
                page.wait_for_timeout(1200)
                btn = page.locator("tbody a:has-text('淨值組成'), tbody button:has-text('淨值組成')").first
                if btn.is_visible(timeout=1500):
                    btn.click(timeout=2000)
                    page.wait_for_timeout(1000)
                    parsed, _ = parse_single_page(page)
                    if parsed:
                        dt_use = parsed[4] if parsed[4].startswith(ym) else f"{ym}-28"
                        if merge_history_entry(db, code, name, pid, pname, ym, dt_use, parsed[0], parsed[1], parsed[2], parsed[3], "fubon_backfill"):
                            added += 1
            except Exception:
                continue
            time.sleep(0.4)
        return added

    # --- 4. 凱基（年份/月份切換 + 點第一列「淨值組成」）---
    if pid == "kgi":
        for yr, mo, ym in months:
            if yr < 2022:
                continue
            if ym in (db["items"].get(code, {}).get("history") or {}) and (db["items"][code]["history"][ym].get("incomeBuf") is not None):
                continue
            try:
                for txt_val in (f"{yr} 年", f"{yr}年", f"{mo:02d} 月", f"{mo:02d}月"):
                    loc = page.locator(f"button:has-text('{txt_val}'), a:has-text('{txt_val}'), li:has-text('{txt_val}')").first
                    if loc.is_visible(timeout=900):
                        loc.click(timeout=1200)
                        page.wait_for_timeout(600)
                btn = page.locator("tbody a:has-text('淨值組成'), tbody button:has-text('淨值組成'), tbody span:has-text('淨值組成')").first
                if btn.is_visible(timeout=1200):
                    btn.click(timeout=1500)
                    page.wait_for_timeout(800)
                    parsed, _ = parse_single_page(page)
                    if parsed:
                        dt_use = parsed[4] if parsed[4].startswith(ym) else f"{ym}-28"
                        if merge_history_entry(db, code, name, pid, pname, ym, dt_use, parsed[0], parsed[1], parsed[2], parsed[3], "kgi_backfill"):
                            added += 1
                    try:
                        close_btn = page.locator("button:has-text('×'), .close, button.btn-close").first
                        if close_btn.is_visible(timeout=600):
                            close_btn.click(timeout=800)
                    except Exception:
                        pass
            except Exception:
                continue
            time.sleep(0.4)
        return added

    # --- 5. 復華（輸入起迄日期查詢最長 3 年，直接讀表格 A/B/C）---
    if pid == "fhtrust":
        tables = read_all_tables(page)
        for yr, mo, ym in months:
            if yr < datetime.datetime.now(TW_TZ).year - 3:
                continue
            for rows in tables:
                hit = extract_month_end_from_rows(rows, ym)
                if hit:
                    if merge_history_entry(db, code, name, pid, pname, ym, hit[4], hit[0], hit[1], hit[2], hit[3], "fhtrust_backfill"):
                        added += 1
                    break
        return added

    # --- 6. 大華銀（切換年份/月份，直接讀表格 A/B/C）---
    if pid == "uob":
        for yr, mo, ym in months:
            if yr < 2024:
                continue
            if ym in (db["items"].get(code, {}).get("history") or {}) and (db["items"][code]["history"][ym].get("incomeBuf") is not None):
                continue
            try:
                y_loc = page.locator(f"button:has-text('{yr}年'), a:has-text('{yr}年'), li:has-text('{yr}年'), option:has-text('{yr}年')").first
                if y_loc.is_visible(timeout=900):
                    y_loc.click(timeout=1200)
                    page.wait_for_timeout(400)
                m_loc = page.locator(f"button:has-text('{mo:02d}月'), a:has-text('{mo:02d}月'), li:has-text('{mo:02d}月')").first
                if m_loc.is_visible(timeout=900):
                    m_loc.click(timeout=1200)
                    page.wait_for_timeout(400)
                q_btn = page.locator("button:has-text('查詢')").first
                if q_btn.is_visible(timeout=800):
                    q_btn.click(timeout=1500)
                    page.wait_for_timeout(1200)
                tables = read_all_tables(page)
                for rows in tables:
                    hit = extract_month_end_from_rows(rows, ym)
                    if hit:
                        if merge_history_entry(db, code, name, pid, pname, ym, hit[4], hit[0], hit[1], hit[2], hit[3], "uob_backfill"):
                            added += 1
                        break
            except Exception:
                continue
            time.sleep(0.4)
        return added

    return added


def main() -> int:
    parser = argparse.ArgumentParser(description="FlowSystem v5.2: 23 家投信 ETF 淨值組成 Playwright 爬蟲（含背景 JSON 攔截、自動探勘擴編、無平準金快取略過與三層防呆）")
    parser.add_argument("--providers", default="ALL", help="指定投信代碼（逗號分隔）或 ALL")
    parser.add_argument("--stage", default="all", choices=["all", "core", "exp"], help="批次篩選：all(預設全23家) / core(穩定9家) / exp(擴充14家)")
    parser.add_argument("--output", default="etf_nav_comp_db.json", help="輸出 JSON 檔案路徑")
    parser.add_argument("--manual-set", action="append", default=[], help="手動補登單筆：CODE,B,C[,FACE[,NAV[,DATE]]]")
    parser.add_argument("--backfill", action="store_true", help="嘗試回填歷年 H1(06月)/FY(12月) 期末 A/B/C")
    parser.add_argument("--no-discover", action="store_true", help="關閉第二階段投信官網配息 ETF 自動探勘")
    parser.add_argument("--min-scale-yi", type=float, default=1.0, help="自動探勘納入的最小基金規模（億元，預設 1.0）")
    parser.add_argument("--url-cache", default="etf_nav_comp_urls.json", help="自動探勘網址與無平準金快取檔路徑")
    parser.add_argument("--no-skip-cache", action="store_true", help="忽略無平準金快取略過清單，強制重新探測所有標的")
    args = parser.parse_args()

    today = tw_today_str()
    db = load_existing_db(args.output)
    db["version"] = "1.4"
    db["stage"] = "Phase 1+2 Wave 2 (23 家投信全量排程 · Playwright v5.2 JSON 攔截＋1億門檻自動探勘＋快取略過＋三層防呆)"
    url_cache = load_url_cache(args.url_cache)
    dist_candidates = {} if args.no_discover else load_distributing_candidates(min_scale_yi=args.min_scale_yi)

    if args.manual_set:
        for spec in args.manual_set:
            apply_manual_set(db, spec)

    if args.providers.strip().upper() != "ALL":
        selected = [p.strip().lower() for p in args.providers.split(",") if p.strip()]
    elif args.stage == "core":
        selected = list(CORE_PROVIDERS.keys())
    elif args.stage == "exp":
        selected = list(EXPERIMENTAL_PROVIDERS.keys())
    else:
        selected = list(ALL_PROVIDERS.keys())

    total_ok = 0
    total_err = 0

    if selected:
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            print("[ERR] 尚未安裝 playwright，請執行 pip install playwright && python -m playwright install chromium")
            with open(args.output, "w", encoding="utf-8") as f:
                json.dump(db, f, ensure_ascii=False, indent=2)
            return 0

        with sync_playwright() as p:
            launch_args = [
                "--disable-blink-features=AutomationControlled",
                "--no-sandbox",
                "--disable-dev-shm-usage",
            ]
            browser = None
            for ch in ("msedge", "chrome", None):
                try:
                    kwargs = {"headless": True, "args": launch_args}
                    if ch:
                        kwargs["channel"] = ch
                    browser = p.chromium.launch(**kwargs)
                    if ch:
                        print(f"[INFO] 使用系統內建瀏覽器引擎：{ch}")
                    break
                except Exception:
                    continue
            if browser is None:
                browser = p.chromium.launch(headless=True, args=launch_args)

            # 取得瀏覽器原生真實 UA，僅移除 HeadlessChrome 字樣（避免 UA 與 TLS 指紋不一致被 Akamai 阻擋）
            tmp_ctx = browser.new_context(ignore_https_errors=True)
            tmp_page = tmp_ctx.new_page()
            native_ua = tmp_page.evaluate("() => navigator.userAgent")
            tmp_ctx.close()
            clean_ua = native_ua.replace("HeadlessChrome", "Chrome")

            context = browser.new_context(
                user_agent=clean_ua,
                locale="zh-TW",
                timezone_id="Asia/Taipei",
                viewport={"width": 1366, "height": 900},
                ignore_https_errors=True,
                extra_http_headers={
                    "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
                },
            )
            # 隱藏自動化 webdriver 指紋（降低國泰 Akamai Access Denied 機率）
            context.add_init_script(
                "Object.defineProperty(navigator, 'webdriver', { get: () => undefined });"
            )
            # 略過圖片/影音/字型以加速 48+ 檔批次抓取（保留 CSS/JS 確保動態頁籤與表格正常）
            def _block_heavy_assets(route: Any) -> None:
                try:
                    req_url = route.request.url or ""
                    if any(dom in req_url for dom in ("tsit.com.tw", "ezmoney.com.tw")):
                        route.continue_()
                    elif route.request.resource_type in ("image", "media", "font"):
                        route.abort()
                    else:
                        route.continue_()
                except Exception:
                    try:
                        route.continue_()
                    except Exception:
                        pass

            context.route("**/*", _block_heavy_assets)
            page = context.new_page()

            for pid in selected:
                if pid not in ALL_PROVIDERS:
                    print(f"[SKIP] 未知的投信代碼：{pid}")
                    continue
                meta = ALL_PROVIDERS[pid]
                pname = meta["name"]
                click_texts = meta.get("click_texts", [])
                click_selectors = meta.get("click_selectors", [])
                click_steps = meta.get("click_steps")
                step_wait_ms = int(meta.get("step_wait_ms", 2000))
                goto_timeout_ms = int(meta.get("goto_timeout_ms", 30000))
                wait_text = meta.get("wait_text", "")
                delay_sec = float(meta.get("delay", 0.5))
                prev_p = db["providers"].get(pid, {})
                print(f"-> 正在以 Chromium 抓取 [{pname}] ({pid}) ...")
                fetched_for_provider: List[Dict[str, Any]] = []
                last_err_msg = ""

                allow_http = bool(meta.get("allow_http_fallback", False))
                prefer_http = bool(meta.get("prefer_http", False))
                http_timeout = int(meta.get("http_timeout", 20))
                max_consec_err = int(meta.get("max_consecutive_errors", 0))
                consec_err = 0
                clean_misses: List[str] = []
                skipped_cached = 0
                run_targets = list(meta["targets"])
                if not args.no_discover and pid in dist_candidates and pid in PROVIDER_DISCOVERY_CONFIG:
                    cand_list = dist_candidates[pid]
                    discovered_map = discover_provider_urls(page, pid, [c for c, _, _ in cand_list], url_cache, today)
                    added_disc = 0
                    existing_in_run = {t[0].upper() for t in run_targets}
                    for c_code, c_name, _ in cand_list:
                        if c_code not in existing_in_run and c_code in discovered_map:
                            run_targets.append((c_code, c_name, discovered_map[c_code]))
                            existing_in_run.add(c_code)
                            added_disc += 1
                    if added_disc > 0:
                        print(f"   [DISCOVER] {pname} 自動擴編 {added_disc} 檔配息／主動式 ETF（本次共 {len(run_targets)} 檔）")
                for code, name, url in run_targets:
                    if not args.no_skip_cache and is_in_no_nav_comp_cache(url_cache, code, today):
                        skipped_cached += 1
                        continue
                    if max_consec_err > 0 and consec_err >= max_consec_err:
                        print(f"   [SKIP] {code} {name} 略過（該投信官網連續逾時/異常 {consec_err} 次，啟動快速熔斷）")
                        continue
                    try:
                        row = None
                        dbg = ""
                        if prefer_http:
                            row = fetch_http_fallback(url, code, name, timeout=http_timeout)
                            if row:
                                row["source"] = f"{pid}_http_fast"
                        if not row:
                            row, dbg = scrape_target_with_playwright(
                                context, page, code, name, url, click_texts, click_selectors, wait_text,
                                click_steps=click_steps,
                                step_wait_ms=step_wait_ms,
                                goto_timeout_ms=goto_timeout_ms,
                            )
                        if not row and allow_http and not prefer_http:
                            row = fetch_http_fallback(url, code, name, timeout=http_timeout)
                            if row:
                                row["source"] = f"{pid}_http_ssr"
                        if row:
                            consec_err = 0
                            row["provider"] = pid
                            row["providerName"] = pname
                            row["source"] = row.get("source") or f"{pid}_playwright"
                            if merge_item(db, row):
                                clear_no_nav_comp_cache(url_cache, code)
                                fetched_for_provider.append(row)
                                print(f"   [HIT] {code} {name} => B={row['incomeBuf']}, C={row['capBuf']} ({row['date']})")
                            else:
                                print(f"   [REJECT] {code} {name} 未通過三層防呆驗證，已略過")
                        else:
                            print(f"   [MISS] {code} {name} 未擷取到 B/C（{dbg}）")
                            dbg_l = (dbg or "").lower()
                            if (
                                "access denied" not in dbg_l
                                and "debug unavailable" not in dbg_l
                                and "hasb=true, hasc=true" not in dbg_l
                            ):
                                clean_misses.append(code)
                    except Exception as exc:
                        consec_err += 1
                        last_err_msg = str(exc)[:100]
                        print(f"   [ERR] {code} {name} 抓取異常：{last_err_msg}")
                    time.sleep(delay_sec)

                if fetched_for_provider and clean_misses:
                    for mc in clean_misses:
                        prev_it = db["items"].get(mc) or {}
                        if prev_it.get("incomeBuf") is not None and prev_it.get("capBuf") is not None:
                            continue
                        mark_no_nav_comp_cache(url_cache, mc, pid, today)
                if skipped_cached > 0:
                    print(f"   [CACHE-SKIP] {pname} 已依快取略過 {skipped_cached} 檔無平準金標的")

                if args.backfill:
                    bf_total = 0
                    for code, name, url in meta["targets"]:
                        bf_n = backfill_target_history(page, pid, pname, code, name, url, db)
                        if bf_n > 0:
                            bf_total += bf_n
                            print(f"   [BACKFILL] {code} {name} 新增 {bf_n} 期歷史期末快照")
                    if bf_total > 0:
                        print(f"   [BACKFILL-OK] {pname} 累計新增 {bf_total} 期")

                if fetched_for_provider:
                    db["providers"][pid] = {
                        "name": pname,
                        "status": "ok",
                        "updatedAt": today,
                        "count": len(fetched_for_provider),
                        "error": "",
                    }
                    total_ok += 1
                    print(f"   [OK] {pname} 成功更新 {len(fetched_for_provider)} 檔")
                else:
                    db["providers"][pid] = {
                        "name": pname,
                        "status": "error",
                        "updatedAt": prev_p.get("updatedAt", ""),
                        "count": prev_p.get("count", 0),
                        "error": f"{today} Playwright 未擷取到淨值組成（{last_err_msg or '頁面結構差異或防爬阻擋'}），已保留舊資料",
                    }
                    total_err += 1
                    print(f"   [WARN] {pname} 未取得新資料，已保留舊資料並標記需手動補登")

            browser.close()

    if url_cache.get("providers") or (url_cache.get("noNavComp") or {}).get("codes"):
        try:
            with open(args.url_cache, "w", encoding="utf-8") as f:
                json.dump(url_cache, f, ensure_ascii=False, indent=2)
        except Exception:
            pass
    db["updatedAt"] = today
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)

    print(f"=== 完成：{args.output}（成功 {total_ok} 家 / 待手動或異常 {total_err} 家 / 累計收錄 {len(db['items'])} 檔）===")
    return 0


if __name__ == "__main__":
    sys.exit(main())