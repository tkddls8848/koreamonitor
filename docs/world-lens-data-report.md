---
noindex: true
---

# World Lens data layer

## Embedded store inventory

This inventory uses the Nov 30, 2026 UTC embedded-store snapshot taken before verification. Counts reflect the stated feed and window. Some keys in the file had already expired by the time the server was restarted.

| Candidate | Country coverage in the embedded snapshot | Freshness and depth |
| --- | --- | --- |
| Policy pressure | 13 targets with a directed sanctions or tariff link in seven days | Nov 30 snapshot with bounded rolling evidence. No daily country-lens history. |
| Conflict | 84 UCDP country-day series over its complete rolling year, 39 countries named in the unrest feed, 31 military CII scores | UCDP has 366 daily totals through Oct 2026. Unrest is a recent event feed and military CII is point-in-time. Each describes the locations or countries the feed observed. |
| Economic cycle | 17 OECD CLI country series | Monthly, with latest level and one-month change. G20 and OECD aggregate series are excluded. |
| Growth | 191 IMF growth records | Nov 20 fetch. The existing growth view uses the current year (including WEO estimates) and keeps release deltas. |
| Inflation | 133 usable recent monthly IMF national YoY values; 27 Eurostat national series present | Aug–Oct 2026 for the 133 IMF values. The IMF latest projection holds approximately 14 months of monthly levels. |
| Food prices | 27 countries with a local price dated August or later across 33 food-source keys. The global FAO index has zero country observations. | Local baskets have different items, units and sampling. The FAO Food Price Index stores 12 monthly global points. |
| Energy | 24 oil-trade countries and 18 gas-storage countries | Oil-trade view through Oct 2026, with monthly country series. Gas storage and disruption sets are separate feeds. |
| Financial stress | 186 WEO debt entries, 120 World Bank external-debt records and 45 measured FX currencies | Debt feeds fetched Nov 20. The FX key is one quote snapshot and currencies can span several countries. Funding stress primarily covers US funding and global stress. |
| Trade | 197 country IDs and 17 chapters in the scenario manifest; 259 Comtrade reporter-to-world keys including aggregates | Route exposure is the latest modeled snapshot. Comtrade series carry up to 30 annual observations per reporter. |
| Displacement | 210 keyed rows in the annual UNHCR summary (196 with positive refugee counts) and 26 IOM DTM operations | UNHCR year-labeled stock. DTM coverage varies by operation. |
| Geopolitical risk | 44 country GPR values | Monthly country point; 730 daily observations belong to the global index. |
| Sanctions | 177 in the country-count key, 12 in the sanctions-pressure preview | Nov 19 list date. The count key is a stock of listed associations and changes are published separately. |

## Coverage and methods

| Lens ID | Headline and higher values | Country reading period |
| --- | --- | --- |
| `conflict` | UCDP GED and Candidate Events best-estimate deaths from organized violence, grouped by event location. Higher means more recorded deaths. | Trailing 12 calendar months through the newest event day in a complete source window. The uncapped, deduplicated daily series sums UCDP's reported best estimates without a per-event minimum. A country with no recorded deaths in that complete window is measured as 0. An incomplete window or an older cache without the best-estimate daily aggregate leaves the lens unavailable. |
| `growth` | Real GDP annual change, %. Higher means faster growth. | Prior calendar year in the latest IMF WEO vintage. Published historical estimates can be revised. |
| `inflation` | National CPI year-over-year change, %. Higher means faster price rises. | Latest usable month within 150 days (120 until Dec 6, 2026), with a national CPI observation for the same month a year earlier. |
| `debt` | General government gross debt as % of GDP. Higher means more debt relative to GDP. | Prior calendar year in the latest IMF WEO vintage. |
| `trade` | Goods and services imports plus exports as % of GDP. Higher means more trade intensity. | Latest available WDI reading in the three completed calendar years. |
| `fuel-imports` | Fuels as % of merchandise imports. Higher means fuels make up more of those imports. | Latest available WDI reading in the three completed calendar years. |
| `displacement` | Refugees abroad by country of origin, in people. Higher means more refugees abroad. | UNHCR origin aggregates for the latest preceding year with at least 100 reported origins, looking back up to three years. |
| `pressure` | Incoming sanctions plus tariff impact-link points, higher for more captured pressure. **Partial.** | Directed, qualifying links seen in the preceding seven days. Components provide the points by kind and `asOf` is the newest qualifying evidence. |
| `cycle` | OECD CLI, 100 = trend. Higher means the indicator is further above trend. **Partial.** | Latest country month within 120 days. |
| `gpr` | Caldara–Iacoviello country GPR. Higher means more country-related geopolitical risk coverage in the newspapers analyzed. **Partial.** | Latest country month within 120 days. |

### Fixed display scales

The map shows five fixed classes in each lens's original units. The table lists the raw goalposts in order. Count-like lenses score zero at 0 and interpolate logarithmically between the five positive goalposts, which map to 20, 40, 60, 80 and 100. Any smaller positive reading scores 20. Rate and index lenses interpolate linearly between their goalposts. Sequential goalposts map to 0, 20, 40, 60, 80 and 100. Growth and cycle include a midpoint at 50 between the 40 and 60 goalposts. Growth's bands allow for routine positive expansion while keeping zero growth at the center. Display scores clamp at the endpoints. Each class includes its lower cut and stops below its upper cut, except for the separate zero class in the count lenses.

| Lens | Units | Goalposts | Five map classes, low to high |
| --- | --- | --- | --- |
| Conflict | Recorded deaths | 1, 10, 100, 1,000, 10,000 | 0 · 1–9 · 10–99 · 100–999 · 1,000+ |
| Growth | Annual GDP change, % | −6, −2, −0.5, **0**, 2, 5, 10 | &lt;−2 · −2 to &lt;−0.5 · −0.5 to &lt;2 · 2 to &lt;5 · 5+ |
| Inflation | CPI change, % year over year | −3, 0, 2, 4, 8, 20 | &lt;0 · 0 to &lt;2 · 2 to &lt;4 · 4 to &lt;8 · 8+ |
| Debt | % of GDP | 0, 30, 50, 70, 100, 150 | &lt;30 · 30 to &lt;50 · 50 to &lt;70 · 70 to &lt;100 · 100+ |
| Trade | % of GDP | 0, 45, 65, 90, 125, 200 | &lt;45 · 45 to &lt;65 · 65 to &lt;90 · 90 to &lt;125 · 125+ |
| Fuel imports | % of merchandise imports | 0, 5, 10, 15, 25, 40 | &lt;5 · 5 to &lt;10 · 10 to &lt;15 · 15 to &lt;25 · 25+ |
| Refugees abroad | People | 1, 100, 1,000, 100,000, 1,000,000 | 0 · 1–99 · 100–999 · 1,000–99,999 · 100,000+ |
| Policy pressure | Impact-link points | 1, 5, 8, 15, 50 | 0 · &gt;0 to &lt;5 · 5 to &lt;8 · 8 to &lt;15 · 15+ |
| Economic cycle | OECD CLI index | 97, 99, 99.75, **100**, 100.25, 101, 103 | &lt;99 · 99 to &lt;99.75 · 99.75 to &lt;100.25 · 100.25 to &lt;101 · 101+ |
| Geopolitical risk | Country GPR index | 0, 0.05, 0.12, 0.25, 0.5, 1.5 | &lt;0.05 · 0.05 to &lt;0.12 · 0.12 to &lt;0.25 · 0.25 to &lt;0.5 · 0.5+ |

Refugees abroad uses absolute counts to answer how many people are living abroad as refugees by origin. A rate per resident could answer a different question about the relative scale of displacement. The embedded demographics snapshot provides working-age population estimates. It lacks a matched all-age population series for the UNHCR reporting year and origin set, so a per-capita join would change the denominator or reduce coverage.

Rankings and profiles show the raw reading first. Descending competition ranks use raw values even past the display cap. Equal raw values share a position. Count-like zero readings remain measured and unranked. A missing observation has no raw value, display score or rank. Annual `asOf` values mark year-end, monthly values identify the first day of the reported month, and policy pressure carries an evidence timestamp.

The archive retains a 90-day span inclusive of both endpoints and writes only changed values, periods and explicit gaps. The latest successful write within a UTC day replaces that day's snapshot. The archive builds from actual collection dates. The source period and the archive date answer different questions. The API first compares the exact archived endpoints for 7- and 30-day changes, then uses a like-for-like older observation from source history when available. Lenses whose level is itself a return (`changeKind: 'own-return'` in the catalog: currency value and equity benchmarks) instead show the series' own move over 7 or 30 days, computed by the collector from the source's daily rates or closes. The Workbench calculates 90-day ranking changes from the exact archived endpoint. Missing observations or comparison bases remain unmeasured.

The API exposes the ranked country set at `get-world-lenses`, profiles and history for one to three countries at `get-country-lens-profile`, and event exposure at `get-event-exposure`, all under `/api/world-overview/v1`. The World Lens RPCs read on demand. Annual inputs refresh daily. The watch collector rebuilds the lens archive after the impact-link collector using the latest published UCDP, CPI, CLI, GPR and annual inputs.

### Recent lenses

| Lens | Native units and measurement | Source cadence | Level goalposts | Change thresholds |
| --- | --- | --- | --- | --- |
| Currency value | 30-calendar-day change in the USD price of one unit of local currency, %; positive is a stronger currency. USD users are measured at zero. | Daily | −12, −4, −1, 0, 1, 4, 12% | 7 days ±0.5, ±2%; 30 days ±1, ±4% |
| Equity benchmarks | 30-calendar-day local-currency price return, %. Uses previous completed exchange-date bars and the nearest earlier session within five calendar days if a target falls on a market closure. | Daily | −20, −7, −2, 0, 2, 7, 20% | 7 days ±1, ±4%; 30 days ±2, ±7% |
| Conflict news coverage | Recent 7-day share of conflict-coded country article observations minus the preceding 7-day share. Both windows require all 96 export cohorts per day and at least 300 article observations for the country. Article counts are deduplicated within each cohort. | Existing hourly GDELT 2 Events materializer, complete UTC windows | −15, −5, −1, 0, 1, 5, 15 percentage points | ±1, ±5 percentage points |
| Industrial activity | National tropospheric NO₂, YoY % from NASA OMI. Compares valid daily means over 56 days with the matching calendar days a year earlier, using existing cloud and holiday screens. NO₂ also varies with traffic, weather, and other emissions. | Daily | −50, −20, −5, 0, 5, 20, 50% | ±2, ±10 percentage points |
| Travel advisories | Highest country-level advisory tier from the US and Australian four-tier registers. Requires both registers to be present. UK and CDC categories and regional advisories use different definitions. | 30 minutes | Discrete tiers 1, 2, 3, 4 | ±1, ±2 tiers |
| Recent earthquakes | Count of M4.5+ epicenters in mapped national land polygons from the USGS seven-day catalog. Excludes offshore locations and ambiguous matches. Zero means no matched inland epicenters. | 30 minutes | 1, 2, 3, 5, 10 events | ±1, ±4 events |
| WHO outbreak reports | Observed country-coded WHO Disease Outbreak News notices in the last 30 days of the local feed. The source covers reported notices, and a country with no matched notice is unmeasured. | Daily | 1, 2, 3, 5, 10 notices | ±1, ±3 notices |
| Sanctions designations | Active OFAC, EU, UK, UN and Canadian list associations by attributed country (see Sanctions designation sources). Coverage follows the stored counts. | Four hours | 1, 10, 100, 1,000, 10,000 associations | ±1, ±10 associations |

Change mode uses five symmetric classes. The neutral class lies between the inner thresholds. The negative and positive classes start at the inner thresholds and intensify at the outer thresholds. A measured zero uses the neutral fill. Countries without a comparison show a missing-data fill and `비교 기준 없음` in the tooltip or ranking. Rankings, movers, and profiles read the same deltas.

The 300-observation floor comes from the GDELT windows ending November 30, 2026 UTC. A floor of 100 still admitted Haiti's −42.23 pp swing. A floor of 200 admitted Colombia's +29.58 pp swing across weeks with 300, 212 and 210 observations. The floor of 300 retained 52 countries with seven-day comparisons, with the largest move at −16.37 pp. This is a fixed coverage rule. Published shares use the observed counts directly.

Each reading retains the total and conflict-coded observation counts for the recent and preceding weeks. When the third week is complete, its counts also travel with the reading as the seven-day comparison evidence. Both readings must qualify for any change or mover. A seven-day change can use three complete, consecutive weeks because the readings share the middle week. Archived comparisons must use qualifying readings whose observation dates are exactly the requested interval apart. Archived readings without counts are unavailable under the new rule. The map and profile display `보도량 부족` when the known counts fall below the floor.

The currency value lens (id `fx-pressure`) replaced a lens that measured the loss against USD. The old reading is the exact negation of the new one, so the first publication after the change negated the retained FX values and source baselines and marked the archive `fxBasis: value`; 7- and 30-day changes stay continuous. The FX source key moved to `world:lens-fx:v2` so a cached reading with the old sign cannot be published. Rankings put the strongest currencies first.

Change mode for the currency value and equity benchmark lenses is the actual move over the selected horizon, in %. A currency that lost value over 30 days is red even when its loss is smaller than a month earlier; until Dec 7, 2026 these lenses subtracted the earlier 30-day figure, which could paint a falling currency teal. Currency moves come from the dated daily rate tables (today against 7 and 30 days earlier) and equity moves from completed exchange closes. Neither reads the lens archive. The level is the 30-day move, so archived dates keep their 30-day change; a 7-day change exists from the first publication that recorded it. A mover for these lenses counts a move past the outer threshold as one class jump, because a return has no earlier level.

The FX mapping comes from [Unicode CLDR 48.2 currency data](https://github.com/unicode-org/cldr-json/blob/48.2.0/cldr-json/cldr-core/supplemental/currencyData.json), used under the [Unicode License](../shared/world-lens-currencies.LICENSE.txt). Euro, CFA franc, and Eastern Caribbean currency users share their respective series. For multiple legal tenders, the mapping uses BTN in Bhutan, HTG in Haiti, LSL in Lesotho, and NAD in Namibia. Panama uses USD at par with the balboa. The Palestinian territories and Zimbabwe are left unmeasured because one locally representative series cannot be selected from their parallel currencies.

The current lens ranking counts identical observations from the same source series once. Expand a row to see its member countries. The movers card uses the same source identity and also matches the change and its horizon.

The existing IODA cache covers 48 hours and keeps up to 100 detections. A seven-day count or severity comparison cannot be derived from it. The general GDACS cache has alert levels but lacks structured impacted-country codes. The earthquake lens uses the existing USGS provider snapshot, which has a comparable magnitude threshold, an explicit seven-day window, and epicenter coordinates.

## v2 움직임 점수 기준

The inner change threshold is the minimum absolute change for a mover. The outer threshold is the goalpost for normalizing magnitude before applying `log1p`. Both use the same raw units as the change map.

| Lens | Noise threshold | Change goalpost |
| --- | ---: | ---: |
| Conflict deaths | 10 | 100 |
| News tension | 1 | 5 |
| Travel advisories | 1 | 2 |
| Sanctions designations | 1 | 10 |
| Policy pressure | 1 | 5 |
| Geopolitical risk | 0.05 | 0.25 |
| Currency value (7 days / 30 days) | 0.5 / 1 | 2 / 4 |
| Equity benchmarks (7 days / 30 days) | 1 / 2 | 4 / 7 |
| Consumer inflation | 0.25 | 1 |
| Economic growth | 0.25 | 1 |
| Government debt | 1 | 5 |
| Economic cycle | 0.1 | 0.5 |
| Trade openness | 1 | 5 |
| Fuel import share | 0.5 | 2 |
| Industrial activity | 2 | 10 |
| Refugees abroad | 100 | 1,000 |
| WHO outbreak reports | 1 | 3 |
| Earthquakes | 1 | 4 |

### Event exposure

For a chokepoint template, the reader scans the existing `supply-chain:exposure:{ISO2}:{HS2}:v1` records. It reports the maximum seeded score across the affected chapters and chokepoints, scaled by the template's disruption percentage, and returns each available component. The maximum avoids adding scores for overlapping routes. The basis distinguishes Comtrade flow-weighted route overlap from the country-route fallback. A missing component or fallback makes the result partial. The score is in model points. Results with zero matched route exposure still count toward the number of countries with evidence.

For an impact-link ID, the reader returns the directed target or both endpoints of an explicitly selected bilateral link. A kind and actor match selects directed links from that actor and sums their observed magnitudes per target. This uses the impact-link snapshot and makes no trade-loss estimate.

### Sources that could improve coverage

| Access | What it would unlock |
| --- | --- |
| [ACLED account and API registration](https://acleddata.com/api-documentation/getting-started) | Comparable conflict and protest event coverage across more countries, subject to API access and usage terms. |
| [UN Comtrade account and API key](https://comtradeplus.un.org/en/api-docs) | More complete bilateral product series and fewer route-only fallbacks where trade reporters publish detail. |
| [EIA API key](https://www.eia.gov/opendata/register.php) | Additional international energy series and more timing detail for some energy exposures. |

## Coverage audit

Audit date: Dec 6, 2026 UTC, against the running personal server. `node scripts/audit-world-lens-coverage.mjs` reprints the table below from `get-world-lenses` and names the priority countries without a value. The universe is the 239 country codes the lenses map. The priority set is 62 countries: the G20 members present in the lens geometry, Russia, the Gulf and wider Middle East, China, Korea's neighbours (JP, KP, TW, HK, MN, VN) and the conflict states (UA, SD, SS, MM, AF, ET, LY, NG, ML, BF, SO, CD).

Every gap is placed in one class:

- **(a) No upstream data.** The source does not publish the country, or the value is older than the lens freshness rule.
- **(b) Our code drops it.** The source has a value and a mapping, filter or curated list discards it.
- **(c) The source blocks it.** Sanctions, delisting, geo-blocking, bot walls or a trust-chain failure stop collection.
- **(d) A keyed, paid or per-exchange feed is needed.** No keyless feed was found.

### Coverage by lens

Measured counts are of 239. The gap classes count the priority countries without a value after the fixes below. Rows with a before value changed in this audit.

| Lens | Measured (before → now) | Priority measured | (a) | (b) | (c) | (d) | Why the rest are missing |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Conflict deaths | 239 | 62 / 62 | 0 | 0 | 0 | 0 | Complete |
| Conflict news coverage | 52 | 40 / 62 | 22 | 0 | 0 | 0 | GDELT has fewer than 300 conflict-coded article observations in a week (AR 217, KW 135, BH 105, MM 58, ML 28 and others). The floor is a fixed lens rule |
| Travel advisories | 212 | 62 / 62 | 0 | 0 | 0 | 0 | Complete |
| Sanctions designations | 177 | 62 / 62 | 0 | 0 | 0 | 0 | Complete |
| Policy pressure | 24 | 20 / 62 | 42 | 0 | 0 | 0 | Needs a directed sanctions or tariff link seen in the last seven days |
| Geopolitical risk | 44 | 33 / 62 | 29 | 0 | 0 | 0 | Caldara–Iacoviello publishes 44 countries |
| Currency value | 236 | 61 / 62 | 1 | 0 | 0 | 0 | PS: no single representative currency, by design |
| Equity benchmarks | 32 → 35 | 23 → 26 / 62 | 8 | 9 | 1 | 18 | See the equity table below |
| Consumer inflation | 135 | 48 / 62 | 13 | 1 | 0 | 0 | The rule moved from 120 to 150 days on Dec 6, 2026 (120 countries to 135): TH, NG, ET, LB and PS (Aug 2026, 127 days old) joined, with BZ, BB, BW, CG, DJ, LK, MK, MR, PE and UY. The IMF newest print is still older than 150 days for 13 priority countries (SY 2019, YE 2015, SD 2023, MM 2020, CD 2017, AF Jan 2025, SS 2025, QA Aug 2025, AE Dec 2025; KW, SO Jul 2026). AU is pinned to its quarterly series on purpose (b). TW and KP are not in the IMF CPI dataset |
| Economic growth | 193 → 195 | 59 → 60 / 62 | 2 | 0 | 0 | 0 | SY and KP are not in the WEO. PS and XK were dropped by a code mapping bug, fixed |
| Public debt | 190 → 192 | 57 → 58 / 62 | 4 | 0 | 0 | 0 | SY, YE, SO, KP are not in the WEO debt series. PS and XK fixed |
| Economic cycle | 17 | 17 / 62 | 45 | 0 | 0 | 0 | The OECD CLI dataflow returns 17 countries plus five aggregates. RU, SA and AR are absent from the response. Requests for NL, PL, CH, NO and SE return nothing |
| Trade openness | 176 | 53 / 62 | 9 | 0 | 0 | 0 | WDI has no 2023–2025 value for QA (latest 2022), JO, NG, YE, SY, SS, MM, KP, TW |
| Fuel import share | 165 | 51 / 62 | 11 | 0 | 0 | 0 | WDI has no recent value: RU stops at 2021, BY 2020, BD 2018, and others have none |
| Industrial activity proxy | 165 | 59 / 62 | 0 | 3 | 0 | 0 | BH, HK and BY are not in the curated NO₂ region list (b) |
| Refugees abroad | 203 | 61 / 62 | 1 | 0 | 0 | 0 | UNHCR has no Taiwan origin row |
| WHO outbreak reports | 5 | 5 / 62 | 57 | 0 | 0 | 0 | Event-driven: only countries named in a WHO notice in the last 30 days |
| Recent earthquakes | 168 | 60 / 62 | 0 | 2 | 0 | 0 | The country polygon file has no geometry for micro-territories such as BH and HK (b) |
| **All lenses** | | | **249** | **15** | **1** | **18** | 283 priority gaps in 18 lenses |

### Equity benchmarks per country

| Class | Countries | Detail |
| --- | --- | --- |
| Measured now | RU, IR, NO plus 32 already measured (35) | RU from the Moscow Exchange ISS, IR from TSETMC, NO from the Oslo Børs Benchmark. Every reading names its provider |
| (b) Fixed, filling | SA, AE, QA, KW, EG, VN, TH, PH, PL (and HU outside the priority set) | Yahoo returns only the latest dated quote for these indexes. The collector now keeps its own daily closes and reports once 30 days exist, which is about Jan 3–6, 2027 for the first of them |
| (c) | AR | Yahoo's last MERVAL bar is dated Oct 16, 2026, so the ledger cannot advance |
| (a) | SS, AF, SO, KP, ET, YE, CD, MM | No operating national benchmark index feed |
| (d) | BH, OM, IQ, SY, LB, JO, PS, LY, NG, ML, BF, MN, PK, BD, KZ, BY, SD, UA | An exchange index exists, but no keyless free feed was found. Saudi Exchange returned 403 to a plain request |

Values now in the lens (30-day local-currency return, source in the period):

| Country | Benchmark | Return | Provider |
| --- | --- | ---: | --- |
| RU | MOEX Russia Index | −7.2275% | Moscow Exchange ISS |
| IR | TEDPIX | +20.6109% | TSETMC |
| IL | TA-125 | +7.0528% | Yahoo Finance |
| TR | BIST 100 | −4.8405% | Yahoo Finance |
| CN | SSE Composite | −1.8307% | Yahoo Finance |
| IN | BSE Sensex | +8.4029% | Yahoo Finance |
| KR | KOSPI | −7.7809% | Yahoo Finance |
| SA, AE, EG | Tadawul, DFM General, EGX 30 | Pending | Yahoo Finance daily ledger, first closes recorded Dec 3–4, 2026 |

### What changed

- **Russia, lens (b).** The lens seeder skipped every entry that was not Yahoo-sourced, so RU was never read even though the country index registry lists it. It now reads the ISS history.
- **Russia, trust chain (c).** `iss.moex.com` chains to the Russian Trusted Root CA, which Node and the public stores reject (`SELF_SIGNED_CERT_IN_CHAIN`). That also stopped the country profile snapshot. `scripts/_moex-fetch.mjs` trusts only that committed root, checks its SHA-256 fingerprint, and only for `iss.moex.com`. A direct snapshot fetch returned IMOEX 2,275.51 with a −2.71% week. The stored `market:stock-index:v1:RU` key is written by the next market-quotes pass on an open-market day, which the Dec 6 weekend run skipped.
- **Iran.** TEDPIX history comes from `cdn.tsetmc.com`, the Tehran exchange's own front-end API, with no key. Only one of its three addresses answers from this network, so the lens waits 2 seconds per address instead of undici's 250 ms. The terms of use were not found in an accessible language and the host has no `robots.txt`; the pass makes one request a day.
- **Latest-quote-only markets.** Yahoo serves a single dated quote for Tadawul, DFM, SET, PSEi, WIG20, BUX, EGX 30, the QE index, Boursa Kuwait and the VN-Index, so no 30-day return was possible. The stocks payload now carries `_closes`, a ledger of daily closes capped at 100 calendar days. Qatar, Kuwait, Egypt and Vietnam use lens-only symbols; Poland, Hungary and Egypt were flagged unavailable in the public enum and stay there.
- **Norway.** `^OSEAX` returns 404. The registry now uses `OSEBX.OL`, the Oslo Børs Benchmark.
- **WEO mapping (b).** The IMF files the West Bank and Gaza as `WBG` and Kosovo as `UVK`; neither is in the ISO table. PS and XK now have growth and debt. The IMF CPI collector had the same gap for `WBG` and now keeps it, although the series is older than the inflation rule.
- **Provenance.** The stocks period text now reads "benchmark · source · start – end", and the lens catalog names Yahoo Finance, the Moscow Exchange ISS and TSETMC.

### Remaining gaps and what would close them

| Gap | What would close it |
| --- | --- |
| Gulf, Levant and North African equity (BH, OM, IQ, JO, LB, SY, LY) | A licensed market data feed, or each exchange's own terms-permitted feed. None was found keyless |
| NG, PK, BD, KZ, MN, BY, UA equity | The same, plus a keyed aggregator such as Twelve Data or Financial Modeling Prep |
| AR equity | Yahoo to resume MERVAL history, or a keyed feed |
| Inflation lag (KW, SO) | A looser rule (170 days) or national statistics offices' own feeds. TH, NG, ET and LB were closed by the 150-day rule |
| Economic cycle for RU, SA, AR and non-G20 | The OECD stopped publishing them in this dataflow; no keyless alternative has the same definition |
| News coverage for 22 priority countries | More GDELT cohorts per week (the 300-observation floor is a fixed rule) |
| Industrial activity for BH, HK, BY and earthquakes for micro-territories | Add curated NO₂ regions with a multi-year OMI backfill; add land polygons for the micro-territories |
| Country risk (CII) conflict family | Fed only by UCDP, an annual floor. ACLED answers 403 for recent events on this account (it needs a paid or research access tier), and GDELT's direct feed returns HTTP 429 so its country events run past their 45-minute budget. `riskScores` is no longer EMPTY (Dec 6, 2026): the build skips ACLED and scores 31 countries from the remaining inputs, and health reads `COVERAGE_DEGRADED` until a second realtime conflict feed is healthy. `supplyVulnerability` is on demand |

### Other features

- **Header ticker (Dec 6, 2026).** Seven Yahoo instruments (US 10Y, S&P 500, Nasdaq, KOSPI, USD/KRW, WTI, gold), now with Nikkei 225, Shanghai Composite, Hang Seng, DAX and Tadawul (TASI), plus OFR stress, SOFR, Treasury auctions, EU gas flows, KR 10Y and KR exports. A quote older than 20 hours shows the day of its last print, and TASI always does: Yahoo serves one dated print for it. The `northAfrica` gas origin is computed and never shown (b).
- **Country profile.** The stock index section answers for the 45-country enum only: 31 had a value at the start of the audit, and RU, SA, AE, IR and EG did not. KR's profile returns every section except the risk score, supply vulnerability and Comtrade flows (the flows reader serves six reporters, none of them KR).
- **Impact links (fixed Dec 6, 2026).** Sanctions actors were limited to the US and Canada lists and tariff actors to the Federal Register. `policy:global-actions:v1` now adds the EU, UK, UN Security Council and Swiss lists (Swiss removed the same day, see source terms) and EU anti-dumping and countervailing regulations. Sanctions and tariff evidence counts for 30 days (was 7), because EU and UN listings come in bursts: the EU's newest listing in the file was Oct 8. Sanctions links went 11 to 23 (US 5 to 12, GB 5, UN 1) and tariff links 22 to 41 (US 18 to 26, EU 12); the pressure lens covers 40 countries (24 before). Skipped: WTO (API needs a key), China MOFCOM and Customs Tariff Commission (HTML pages only), Japan MOF/METI (no dated machine-readable list), Australia DFAT (consolidated list host unreachable from here, XLSX only).

## Live verification

The first live inventory returned a Nov 30, 2026 UTC snapshot after a focused collector pass. The following values are in the raw units listed above. The last two columns are shown from highest to lowest and lowest to highest, respectively.

| Lens | Coverage | Observation period | Highest five | Lowest five |
| --- | ---: | --- | --- | --- |
| Recorded conflict deaths | 239 | 2025-11-01 to 2026-10-31 | UA 91,039, IR 23,728, NG 8,431, YE 7,064, SD 6,340 | KR, JP, DE and other countries tied at zero |
| Growth | 193 | 2025 | SS 41.4, GY 19.3, LY 15.9, KG 11.1, RW 9.4 | GQ −5.8, HT −2.7, MM −2, BO −1.6, IR −0.9 |
| Inflation | 117 | Sep–Oct 2026 | VE 376.9032, IR 88.6578, AR 33.1327, TR 29.7315, RW 20.0476 | TD −1.6529, GW −0.6731, TL −0.0796, BN −0.0695, CR 0.3437 |
| Debt | 190 | 2025 | JP 204.8, SD 204.4, SG 165.7, LY 153.8, GR 146.6 | MO 0, LI 0.5, BN 1.6, TV 2.8, TM 3.1 |
| Trade | 176 | 2023–2025 | HK 396.6454, LU 349.8869, SM 340.9834, SG 320.3060, IE 239.9589 | SD 2.3819, HT 15.8855, VE 25.0115, US 25.0160, PK 27.1935 |
| Fuel import share | 165 | 2023–2025 | BN 65.3972, BF 41.1489, ML 36.2630, MR 34.7147, NG 33.1597 | PF 0.4588, KW 0.6114, AG 0.6778, TT 0.8445, DZ 1.2422 |
| Refugees abroad | 203 | 2025 | UA 5,224,131, SY 4,865,764, SD 2,820,737, AF 2,671,560, SS 2,386,499 | VG, TV, PF, MH, KY (tied at zero, among others) |
| Policy pressure | 5, partial | Nov 25–30, 2026 | IR 16, CN 9, IN 6, BR 5, RU 5 | RU 5, BR 5, IN 6, CN 9, IR 16 |
| Economic cycle | 17, partial | Oct 2026 | BR 102.4283, MX 102.1289, KR 101.9779, CA 101.7892, IN 101.4458 | CN 97.1306, ID 98.4852, ES 99.3528, AU 99.9724, IT 100.0433 |
| Geopolitical risk | 44, partial | Oct 2026 | US 3.7622, RU 1.7238, GB 1.5459, UA 1.4981, IL 1.2723 | TN 0.0068, CL 0.0068, PT 0.0205, HU 0.0205, PE 0.0342 |

Every live mover list was empty because the archive contained one date. Fixture tests exercised exact 7-day and 30-day changes, ties, measured zero, missing days and values, same-day refresh, and the 90-day cutoff.

### Fixed-scale map and Korea profile

The rebuilt personal server returned the Dec 1, 2026 UTC snapshot after collecting impact links and world lenses. The first five counts follow the legend from low to high. Missing counts cover codes without measurements. Policy pressure had only five observed targets across four classes. The conflict map's brightest class covers 17 countries, led by Ukraine (91,039), Iran (23,728) and Nigeria (8,431). All 158 measured zeros use the first class.

| Lens | Five class counts | Missing | KR raw reading | KR observation period | KR rank |
| --- | --- | ---: | --- | --- | ---: |
| Conflict | 158 / 20 / 25 / 19 / 17 | 0 | 0 deaths · 기록된 사망 없음 | Nov 2025–Oct 2026 | Unranked |
| Growth | 2 / 5 / 47 / 89 / 50 | 46 | 1.1% | 2025 | 160 |
| Inflation | 4 / 16 / 38 / 41 / 18 | 122 | 2.8189% | Oct 2026 | 87 |
| Debt | 34 / 51 / 50 / 33 / 22 | 49 | 52.4% of GDP | 2025 | 99 |
| Trade | 29 / 35 / 36 / 40 / 36 | 63 | 86.3616% of GDP | 2025 | 80 |
| Fuel imports | 14 / 38 / 43 / 53 / 17 | 74 | 22.1810% of merchandise imports | 2025 | 25 |
| Refugees abroad | 10 / 40 / 49 / 78 / 26 | 36 | 117 people | 2025 | 148 |
| Policy pressure | 0 / 1 / 2 / 1 / 1 | 234 | No data | — | — |
| Economic cycle | 2 / 1 / 4 / 3 / 7 | 222 | 101.9779 | Oct 2026 | 3 |
| Geopolitical risk | 8 / 14 / 8 / 5 / 9 | 195 | 0.1505 | Oct 2026 | 20 |

The Hormuz template read stored Nov 30 evidence for 197 of 197 manifest countries. 68 had positive exposure and 57 of those had at least one flow-weighted component. The five highest scores were BH 90 (route-only fallback), QA 87.3, JP 69, ZA 61, and KR 60.5. KR's flow-weighted scores were 60.5 for HS 27 and 34.1 for HS 29. The existing model uses the union of importer and exporter route overlaps, which can produce a baseline response for a partner without a confirmed passage through Hormuz. The observed-link example `tariffs:US:CN` returned CN at 9 points.

### Storage and runtime

| Measurement | Size |
| --- | ---: |
| Stored annual inputs, including seed envelope | 34,548 B |
| Stored archive with one UTC date, including seed envelope | 61,123 B |
| World lens responses, including no-data rows | 18,645–30,060 B |
| Three-country comparison response with one UTC date | 11,492 B |
| Hormuz scenario response | 17,571 B |

The pre-run snapshot was 245 MB on disk. The largest key families were World Bank country histories (27.9 MB), yield curves (27.5 MB), story tracks (18.9 MB), and the two intelligence snapshot families (15.2 MB each). The personal server process measured 362 MB working set before the collector and 524 MB after the focused collector, health sweep and RPC checks. This short session did not reproduce the reported 1.9 GB, so it establishes payload contribution and the largest persisted families. It does not establish a cause for long-running memory growth.

Both new datasets reported `OK` in `/api/health`. The overall health state was `UNHEALTHY` during this focused restart of a paused collector installation. The collector and server were stopped after the snapshot had persisted, and port 3000 was confirmed closed.

## Sanctions designation sources

- OFAC: `sanctions:country-counts:v1`, by published address, nationality or flag. It holds no Canadian rows: they carry no country code.
- EU, UK, UN, Canada: `policy:global-actions:v1`. A country-specific regime counts for its state.
- Canada (added Dec 16, 2026): the live list has a regulation name per row and no country, nationality or address field. `CA_REGIME_STATE` in `scripts/_global-policy.mjs` maps each single-state regulation by hand. Ukraine and Moldova (protected states) and JVCFOR, Hamas and settler violence (thematic) stay unassigned: 744 of 5,830 rows on Dec 10. A new regulation stays unassigned until added to the table.
- A designee counts once per list and state (ships by IMO number, people by name and date of birth). The same designee on two lists counts twice.
- Canada's actions in impact links are dated by the list's Date of Listing.
- A 7- or 30-day change is shown only between readings built from the same lists, so Canada joining (or a list dropping out) shows no change.
- Switzerland is not a source (removed Dec 6, 2026).
