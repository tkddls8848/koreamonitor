---
noindex: true
---

# Actions by states other than the US: source survey

The Battle Map impact links and the 정책 압박 (policy pressure) lens were US-centric because the only dated, machine-readable record of a state's actions against foreign targets was the Federal Register. This survey probes the official feeds of China, Japan, the EU, Russia, the UK, India, Korea and others, plus cross-actor aggregators, live from the personal machine on 2026-12-09. Every row was fetched. Nothing was scraped from an HTML page.

Status key: **wired** (in the collector and the impact links), **pass** (reachable, dated, terms allow it, not wired yet), **decision** (the owner must decide because the source is HTML-only or its terms are unclear), **blocked** (unreachable, needs a key, or the site disallows automation).

## Result by actor

| Actor | Status | What flows today |
| --- | --- | --- |
| EU | wired | Council restrictive-measures acts (regulations and decisions naming a state), trade-defence initiation notices, anti-dumping and countervailing duties, sanctions listings |
| UK | wired | Trade Remedies Authority investigations, proposals and imposed measures, sanctions listings |
| Japan | wired | Ministry of Finance anti-dumping and countervailing duty decisions, asset-freeze list additions (via OpenSanctions) |
| China | wired, quiet | Countermeasure, export-control and unreliable-entity listings with China's own dates (via OpenSanctions). Newest listing is 2026-10-12, so none is inside the 30-day window today. Every ministry source is HTML-only or disallows robots |
| Russia | wired, quiet | Entry bans on US citizens (via OpenSanctions). The official legal-act API is reachable and dated, but Russian counter-measure acts name no target state |
| India, Korea, Turkey, OPEC+, Canada, Australia | decision or blocked | See the table below |

## Source table

Date quality: **day** is a calendar date, **time** a timestamp. Target means whether the actor-to-target country pair follows deterministically from the record.

### China

| Source | URL and format | Actions and cadence | Date, language, target | Terms and reachability | Status |
| --- | --- | --- | --- | --- | --- |
| MOFCOM announcements (公告) | `https://www.mofcom.gov.cn/zwgk/zcfb/index.html`, HTML list only. No RSS (`/rss/gg.xml` is 404) | Trade remedies, unreliable entity list, export-control lists. Daily | Day, but the list shows `MM-DD` and the year is only in the URL. Chinese. Target only by reading the text | `robots.txt` is `User-agent: * Disallow:/`. Reachable (200) | blocked: robots disallow all automated access |
| Customs Tariff Commission (国务院关税税则委员会) | Notices appear on `gss.mof.gov.cn` (HTML) and the gov.cn policy library | Tariff changes and retaliatory tariffs. Irregular | Day, Chinese, target in text | `gss.mof.gov.cn` 302s robots to a page, the search host `sousuo.www.gov.cn` has `Disallow: /`. Reachable | decision: a scraper would need the gss list page parser (title, date) and a decision on terms |
| MFA countermeasure announcements (外交部 反制) | `https://www.mfa.gov.cn/web/ziliao_674904/1179_674909/`, HTML list | Sanctions and countermeasure decisions. Irregular | Day, Chinese, target in text | Reachable (200), robots redirect to a page | decision: HTML-only |
| State Council policy list | `https://www.gov.cn/zhengce/zuixin/ZUIXINZHENGCE.json`, JSON (1119 rows) | Laws and regulations (the export-control and anti-foreign-sanctions regulations appear). 0 trade actions in the last year | `DOCRELPUBTIME` day, Chinese, no target | `robots.txt` allows `/1`; reachable | pass, but no actor-to-target content |
| China countermeasure lists | `https://data.opensanctions.org/datasets/latest/cn_sanctions/targets.simple.csv`, CSV (OpenSanctions research dataset) | Unreliable Entity List, Anti-Foreign Sanctions Law, export-control and watch lists, countermeasure targets. About 536 dated listings, newest 2026-10-12. Updated by hand (frequency `never`), last change 2026-11-11 | Day, one dated segment per list ("List of Export Controls - 2026-07-24"), English, target from the entity's country column | CC BY-NC 4.0, personal use. Reachable | wired (quiet) |
| PBoC | not probed | Policy rate changes | n/a | n/a | not an actor-to-target action |

Live sample (cn_sanctions): `IHC Merwede Holding B.V. | nl | List of Export Controls - 2026-07-24`; `Rheinmetall AG | de | List of Export Controls - 2026-07-24`; `Japan Marine United Corporation | jp | List of Export Controls - 2026-02-24`.

### Japan

| Source | URL and format | Actions and cadence | Date, language, target | Terms and reachability | Status |
| --- | --- | --- | --- | --- | --- |
| MOF customs notices | `https://www.mof.go.jp/news.rss`, RSS 2.0, 100 items | Anti-dumping and countervailing duty decisions, FEFTA guidance. Several a month | Time (JST), Japanese. Target is the "…産" origin prefix of the title, matched against CLDR names | PDL1.0 (CC BY compatible), cite the ministry. Reachable | wired |
| METI press releases | `https://www.meti.go.jp/ml_index_release_atom.xml`, Atom, 25 items | Press releases | Time, Japanese. Newest item 2026-06-19, so the feed is stale. The old `/rss/index.xml` and `/press/index.rdf` return 403 | Reachable but stale | blocked: feed not maintained |
| MOF asset-freeze list | `https://data.opensanctions.org/datasets/latest/jp_mof_sanctions/targets.simple.csv` (OpenSanctions mirror of the MOF XLSX), 2834 rows | Designations under the Foreign Exchange Act. Updated every three hours | First-seen time (the official list carries no date column), Japanese programme text. Target from the programme text (ロシア, ベラルーシ…), else the entity's country | CC BY-NC 4.0. Reachable. The official XLSX is at `mof.go.jp/…/economic_sanctions/list.html` | wired |
| METI Russia export-prohibition list | `…/jp_meti_ru/targets.simple.csv`, 619 rows | Export bans on named entities | Every row first-seen on one day (a re-import), so the bulk-load guard ignores it | CC BY-NC 4.0 | wired (quiet) |
| METI End User List | `…/jp_meti_eul/index.json`, PDF source | Export-control end users | Day only inside a PDF | n/a | pass: no dated machine-readable rows |
| e-Gov law API v2 | `https://laws.e-gov.go.jp/api/2/laws?limit=1`, JSON | Amendments of the Foreign Exchange Order and Export Trade Control Order | Day, Japanese. Lists of countries sit in annexed tables, so no deterministic target | Open data. Reachable | pass: no target |
| e-Gov public comment | `https://public-comment.e-gov.go.jp/rss/pcm_list.xml`, RDF | Draft rules, all ministries | Time, Japanese, no target | Reachable | pass: not an action |
| MOFA sanctions press releases | `https://www.mofa.go.jp/rss/index.rdf` is 404 | Asset-freeze announcements | n/a | Reachable, no feed | decision: HTML only |
| Kanpo (官報) | HTML and PDF | Official gazette | n/a | n/a | decision |
| BoJ | `https://www.boj.or.jp/en/rss/whatsnew.xml`, RSS | Policy decisions | Time, English, no target | Reachable | pass: not an actor-to-target action |

Live sample (MOF RSS): `大韓民国産及び中華人民共和国産溶融亜鉛めっき鋼帯及び鋼板に対する不当廉売関税の課税を決定しました | 2026-11-27`; `大韓民国産並びに台湾、澎湖諸島、金門及び馬祖から成る独立の関税地域産ビスフェノールＡに対する不当廉売関税の課税を決定しました | 2026-11-27`; `大韓民国産及び中華人民共和国産水酸化カリウムに対する不当廉売関税の課税期間の延長を決定しました | 2026-11-27`.

### EU and euro area

| Source | URL and format | Actions and cadence | Date, language, target | Terms and reachability | Status |
| --- | --- | --- | --- | --- | --- |
| Cellar SPARQL, trade defence | `https://publications.europa.eu/webapi/rdf/sparql`, SPARQL JSON | Anti-dumping and countervailing duties (L series) and, new, notices of initiation and reviews (C series). Daily | Day, English, target from "originating in …" | EU reuse policy (CC BY 4.0). Reachable (about 1 s) | wired |
| Cellar SPARQL, restrictive measures | same endpoint, regex on "concerning restrictive measures" | Council decisions and regulations, including the sectoral Russia regulation 833/2014. Several a month | Day, English, target from the regime name, protected states (Ukraine, Moldova) dropped | EU reuse policy. Reachable | wired |
| EU Financial Sanctions Files | `https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content`, XML | Listings | Day | Reachable | wired (existing) |
| Council press releases | `https://www.consilium.europa.eu/en/rss/pressreleases.ashx`, RSS (`/en/rss/` is 403) | Sanctions, trade, statements. About 3 of 20 are in the Sanctions category | Time (`a10:updated`), English, target in the title | Reachable | pass: duplicates the SPARQL acts |
| EU sanctions map | `https://www.sanctionsmap.eu/api/v1/regime`, JSON, 392 KB | Regime descriptions | No per-action date | Reachable | pass: reference data |
| DG TRADE TRON | `https://tron.trade.ec.europa.eu/` | Trade-defence case database | n/a | 403 Access Denied | blocked |
| EUR-Lex RSS and daily view | `https://eur-lex.europa.eu/EN/display-feed.html?rssId=162` | Official Journal | n/a | HTTP 202 challenge page (WAF) | blocked: use SPARQL |
| ECB press | `https://www.ecb.europa.eu/rss/press.html`, RSS | Speeches, decisions | Time, English, no target | Reachable | pass: not an actor-to-target action |
| DMA and DSA decisions | no dated feed found | Decisions against named firms | n/a | n/a | decision: actor-to-target is a company, not a country |

Live sample (restrictive measures): `2026-11-25 | Council Regulation (EU) 2026/2632 … amending Regulation (EU) No 833/2014 concerning restrictive measures in view of Russia’s actions destabilising the situation in Ukraine | RU`; `2026-11-23 | Council Decision (CFSP) 2026/2621 … amending Decision (CFSP) 2019/1894 concerning restrictive measures in view of Türkiye’s unauthorised drilling … | TR`; trade defence `2026-12-04 | Notice of initiation of an anti-dumping proceeding concerning imports of trimethylolpropane (TMP) originating in the People’s Republic of China | CN`.

### Russia

| Source | URL and format | Actions and cadence | Date, language, target | Terms and reachability | Status |
| --- | --- | --- | --- | --- | --- |
| Official legal-act publication | `http://publication.pravo.gov.ru/api/Documents?Block=president&PageSize=100&Index=1&PublishDateFrom=…&PublishDateSearchType=0`, JSON. Also `/api/Rss`, OpenAPI at `/swagger/v1/swagger.json`. `PageSize` must be 10, 30, 100 or 200; plain HTTP | Presidential decrees, laws and government decrees: special economic measures, export licensing, visa regimes | Day (`publishDateShort`), Russian. Counter-measure acts say "unfriendly states" without naming one, and country names are inflected | Reachable without a certificate problem. No terms stated | pass: no deterministic target (see below) |
| Entry bans on US citizens | `…/ru_mfa_sanctions/targets.simple.csv` (mirror of `mid.ru/ru/maps/us/1814243/`), 2140 rows | Entry bans | First-seen days are bulk loads (2025-01-09, 2026-07-03), so the guard keeps them as stock | CC BY-NC 4.0 | wired (quiet) |
| Central Bank | `https://www.cbr.ru/rss/RssPress`, RSS | Key-rate decisions, bank rules | Time, Russian, no target | Reachable | pass: not an actor-to-target action |
| Government news | `http://government.ru/all/rss/`, RSS | Press | Time, Russian | Reachable | pass: no target |
| Kremlin | `http://kremlin.ru/events/president/news/rss` | Press | n/a | 404 | blocked |

What a year of the legal-act API shows: 59 presidential acts match "special economic measures". Their titles amend earlier decrees (for example "О внесении изменения в Указ … № 723 «О применении дополнительных специальных экономических мер в топливно-энергетической сфере»") and name no country. The only acts that name a country are visa regimes that relieve entry for China and Vietnam. Reading the targets would need the government's list of unfriendly states, which is a policy decision, not a title match.

Live sample: `2026-10-12 | Указ № 727 «О внесении изменения в Указ … № 723 «О применении дополнительных специальных экономических мер …»»`; `2026-10-12 | Указ № 730 «О временном порядке въезда … граждан Социалистической Республики Вьетнам»`; `2026-09-17 | Указ № 665 «О продлении действия отдельных специальных экономических мер …»`.

### UK

| Source | URL and format | Actions and cadence | Date, language, target | Terms and reachability | Status |
| --- | --- | --- | --- | --- | --- |
| Trade Remedies Authority | `https://www.gov.uk/api/search.json?filter_organisations=trade-remedies-authority&count=100&order=-public_timestamp&fields=…`, JSON (also an Atom feed) | Investigations, proposals, imposed and extended measures. Several a month | Time (`public_timestamp`), English, target from the origin countries in the title and summary | Open Government Licence v3. Reachable | wired |
| OFSI and FCDO sanctions | UK Sanctions List XML (existing), Atom feeds for OFSI and FCDO | Designations | Day | Reachable | wired (existing) |
| Export Control Joint Unit notices | same search API with `filter_organisations=export-control-joint-unit` | Notices to exporters, licensing statistics | Time, English. Notices carry no target country | OGL | pass: no target |

Live sample: `2026-12-03 | TRA to investigate imported coated steel products | IN TW TR VN`; `2026-12-02 | TRA proposes new anti-dumping measure on boom lifts from China | CN`; `2026-11-19 | New measure imposed on hot-rolled steel plate from South Korea | KR`.

### India, Korea, Turkey and others

| Source | URL and format | Reachability and terms | Status |
| --- | --- | --- | --- |
| India DGTR | `https://www.dgtr.gov.in/` HTML | Connect timeouts on both schemes | blocked |
| India DGFT notifications | `https://www.dgft.gov.in/CP/?opt=notification`, HTML (287 KB) | Reachable. A scraper would parse the notification table (number, date, subject). Terms not found | decision |
| India CBIC customs | `https://taxinformation.cbic.gov.in/` | TLS chain does not verify (UNABLE_TO_VERIFY_LEAF_SIGNATURE) | blocked: needs a pinned CA, not added |
| India eGazette | `https://egazette.gov.in/` | Same TLS failure | blocked |
| India PIB | `https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3`, RSS | Reachable, Hindi, no trade-remedy items in the sample | pass: not useful |
| Korea Trade Commission (KTC) | `https://www.ktc.go.kr/`, HTML | Reachable, `robots.txt` allows. A scraper would parse the 조사게시판 list. Terms not found | decision |
| Korea data.go.kr | 무역구제 datasets 3039967, 3038723, 3039436, 15176808 | Annual statistics or one-time exports, no fresh actions. `DATA_GO_KR_SERVICE_KEY` is not needed | pass: not fresh |
| Korea law.go.kr open API | `https://www.law.go.kr/DRF/…` | Needs a registered OC id | blocked: needs a key |
| OPEC+ | `https://www.opec.org/` and its RSS paths | 403 (Cloudflare) | blocked |
| Turkey Resmî Gazete | `https://www.resmigazete.gov.tr/`, HTML (200 KB). `/rss/eskiler.xml` is 404 | Reachable | decision: HTML only |
| Turkey Ministry of Trade | `https://ticaret.gov.tr/`, HTML | Reachable | decision: HTML only |
| Canada Gazette | `https://gazette.gc.ca/rss/` | 403 | blocked |
| Canada CBSA SIMA | `https://www.cbsa-asfc.gc.ca/sima-lmsi/` | Old URL 404, menu page HTML | decision |
| Canada SEMA list | `CA` list in `_global-policy.mjs` (the `sema-ca` screening source is separate) | Reachable | wired |
| Australia Anti-Dumping Commission | `https://www.adcommission.gov.au/`, HTML | Reachable | decision: HTML only |
| Australia DFAT consolidated list | `https://www.dfat.gov.au/…/consolidated-list`, HTML page, XLSX download | Page reachable, list is XLSX with no dated column | decision |

### Aggregators

| Source | URL and format | Reachability and terms | Status |
| --- | --- | --- | --- |
| OpenSanctions per-dataset tables | `https://data.opensanctions.org/datasets/latest/<dataset>/targets.simple.csv`, `index.json` (523 datasets) | CC BY-NC 4.0, personal non-commercial use, attribute. Reachable. Other datasets of interest: `tw_shtc` (Taiwan strategic high-tech entity list, 10,442 rows), `ua_nsdc_sanctions` (Ukraine, 22,671 rows, 21 MB), `hk_cedb_sanctions`, `tr_fcib` | wired for JP, CN and RU; the others pass |
| Global Trade Alert | `https://api.globaltradealert.org/api/v1/data/` | 403 "Authentication credentials were not provided" | blocked: needs a key. Best single source for CN, JP, IN and RU measures if a key is issued |
| WTO | `https://www.wto.org/library/rss/latest_news_e.xml`, `docs.wto.org`, I-TIP | News RSS only. The documents API needs a key (401). I-TIP is HTML tables | blocked |
| GDELT | already collected as country and dyad tension counts | No per-action rows with titles. CAMEO sanction codes (163, 172) would give actor and target but no title | decision |
| ICEWS and POLECAT | not probed | n/a | not checked |
| UN Comtrade | trade flows, not actions | n/a | not applicable |

## How targets are derived

- Official lists with a country column or regime name use it (EU, UK, UN, existing).
- Duty and measure titles name the origin. English and Japanese titles are matched against CLDR country names (`Intl.DisplayNames`, the same data as the ICU shipped in Node) plus a short table of official long forms ("中華人民共和国", "People’s Republic of China"). Japanese headings read only the "…産" prefix, so a product word such as タイヤ cannot read as タイ (Thailand). Chinese and Russian maps exist (`scripts/_country-names-i18n.mjs`) but no wired source uses them; Russian names are matched in the nominative only, because acts inflect them.
- A record that names no country is counted and creates no link.
- The original-language title is the evidence. No translation is generated, so the optional free-LLM Korean summary was not added.

## Decisions for the owner

1. **China.** Every ministry source is HTML-only and MOFCOM's `robots.txt` forbids all automated access. Options: accept the OpenSanctions research table (quiet, but dated by China itself), request a Global Trade Alert key, or approve a parser for the Customs Tariff Commission list page on `gss.mof.gov.cn` and the MFA announcement list (terms were not found, so the safest path is a key for Global Trade Alert).
2. **Russia.** Decide whether "special economic measures" acts should count against the unfriendly-states list as one bloc link.
3. **India, Korea and Turkey.** All are HTML-only. A parser needs the list-page structure above and a terms decision.
4. **OpenSanctions.** It is CC BY-NC 4.0. It is fine for this personal dashboard and would need a licence if the dashboard were ever published.
