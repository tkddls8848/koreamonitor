# Source terms

Internal note on what the upstream data sources allow and what credit they ask for. It was written on 2026-12-12 from the source-attribution manifest (terms read in early December 2026) before that manifest and its generator were removed. It is not regenerated: add a row by hand when a source is added, and re-read the provider's terms before relying on an old row.

The dashboard is private and non-commercial. Several terms below only permit that. Before any publication, redo this review; see [public-launch-disclosures](internal/public-launch-disclosures.md). The credit lines shown in the UI footer are the static list in `src/config/data-credits.ts`.

## Decisions

| Source | Decision | Reason |
|---|---|---|
| TradingView scanner | Removed (2026-12-06) | Terms of Use section 12 prohibit robots, scrapers and querying undocumented endpoints |
| Swiss SECO SESAM sanctions list | Removed (2026-12-06) | Reuse needs the copyright holder's written consent |
| TeleGeography submarine cables | Removed, replaced with OpenStreetMap (ODbL) | Paid commercial licence |
| Global Trade Alert | Dropped | Needs a key; the owner decided not to use it |
| Tehran Stock Exchange (TSETMC) | Kept for private use | No terms of use found in an accessible language |
| OpenSanctions | Kept for private use | CC BY-NC 4.0: personal, non-commercial use with attribution; publishing would need a licence |
| IMF (DataMapper, SDMX, PortWatch) | Kept with limits | Terms prohibit automated bulk download without permission and LLM training use; keep pulls small, targeted, infrequent and cached; commercial reuse needs permission |
| adsb.fi, airplanes.live, OpenSky | Kept for private use | Non-commercial use |
| KMA earthquake and warning services, AirKorea fine-dust alerts (apis.data.go.kr, DATA_GO_KR_SERVICE_KEY) | Used, licence not confirmed | Read on demand for KoreaMonitor (earthquakes every minute, warnings every 5, alerts every 10, only while the screen is open). The portal usage-permission notice of each service could not be read on 2026-12-24 (the portal search tool was offline), so their licence and quotas are unconfirmed; check the detail pages before any publication |
| OpenFreeMap vector tiles (tiles.openfreemap.org, OpenMapTiles schema, OpenStreetMap data) | Used for the KoreaMonitor basemap | Free, no key. Attribution is required and shown on the map: OpenFreeMap, OpenMapTiles, OpenStreetMap contributors (ODbL). Read on 2026-12-25 from the project's site; there is no service guarantee, so the screen keeps its markers, province shapes and list working when the tiles do not arrive |
| Natural Earth admin-1 boundaries (public/data/korea-provinces.geojson) | Used | Public domain; see scripts/build-korea-provinces.mjs |
| 시도 and 시군구 boundaries (public/data/korea-sido.json, korea-sgg.json) | Used, CC BY 4.0 with attribution | Administrative-dong boundaries of 통계청 SGIS (공공누리 type 1), converted by vuski/admdongkor (ver20260701) and merged and simplified by DevMinGeonPark/mapcn-kr (`data/sido.json`, `data/sgg.json`, byte-identical copies plus an `attribution` member). The screen must show: 통계청 SGIS 행정동 경계를 가공 (vuski/admdongkor, mapcn-kr), CC BY 4.0. Remaining risk, checked 2026-12-25: SGIS's copyright policy frees only material marked 공공누리 and the mark was not found on its download page; data.go.kr 15129688 publishes SGIS boundaries without restriction |
| Wanted Sans Variable (public/fonts/wanted-sans/) | Used, committed unmodified | SIL Open Font License 1.1 (text beside the font). The reserved font name means the file is kept exactly as released, not subsetted or renamed; source github.com/wanteddev/wanted-sans |
| 행정안전부 긴급재난문자 (safetydata.go.kr, SAFETYDATA_API_KEY) | Not used yet | Needs its own key; the code has a slot that reports key missing and calls nothing. Terms to be read when the key is issued |
| SPDR, EU Financial Sanctions Files, MOEX, PortWatch data licence, regional energy regulators | Unconfirmed | The terms could not be read or no data licence was found |

## Reviewed data sources

"Limits" means the recorded terms contain a prohibition, a permission requirement or a non-commercial condition; read them before changing how the source is used.

| Host | Allowed | Licence and conditions | Required attribution |
|---|---|---|---|
| acleddata.com | yes, with limits | ACLED End User License Agreement (non-commercial incl. internal use); corporate licence needed for commercial entities. Limits: Automated access only through ACLED's designated API in strict compliance with rate limits (EULA 7.2); scraping/crawling the site prohibited (3.3). Conditions: Registered account/API key, API … | Per ACLED Attribution Policy (incorporated by reference; not retrieved); AI uses must clearly attribute ACLED (EULA 7.3) |
| agsi.gie.eu | yes | Free reuse/repackaging allowed (no formal licence text found). Conditions: Register for an API key (mandatory for non-data-providers); credit GIE/AGSI as source; GIE may deactivate the key if no credit is given. Checked 2026-12-06 (agsi.gie.eu/account); from search summaries of the official page. | Minimum: mention GIE, AGSI or ALSI as the data source (GIE account page) |
| api.abuseipdb.com | yes | AbuseIPDB Terms of Use (custom). Limits: Free account about 1,000 checks/day (FAQ snippet; may have changed); blacklist endpoint 10,000 IPs, updated every 24h. Conditions: Own account/API key; website terms bar automated access except via the official API; stay within daily quota. Checked 2026-12-06 … | not verified |
| api.adsb.lol | yes | Open Database License (ODbL) 1.0 | adsb.lol; preserve ODbL attribution and link to https://adsb.lol/. |
| api.airplanes.live | yes, with limits | Custom: 'Non-Commercial Use', no SLA. Limits: 1 request per second; no feeder currently required (may change). Conditions: Non-commercial use only; max 1 req/s; no uptime guarantee. Checked 2026-12-06 (airplanes.live/api-guide/); from search summaries of the official page. | not stated in retrieved snippet |
| api.cloudflare.com | yes | n/a. Limits: n/a. Conditions: Not a data source: management API of the owner's own Cloudflare account (KV/R2 storage), used with the owner's own token. Checked 2026-12-06 (www.cloudflare.com/terms/). | n/a |
| api.data.apps.fao.org | yes | FAOSTAT CC-BY; attribution to FAO required | FAO. FAOSTAT. https://www.fao.org/faostat/ |
| api.eia.gov | yes | Public domain (US Government). Conditions: Register a free API key; give 'Source: U.S. Energy Information Administration'; do not use EIA logo; third-party items may be copyrighted. Checked 2026-12-06 (www.eia.gov/about/copyrights_reuse.php). | Source: U.S. Energy Information Administration (date) |
| api.fas.usda.gov | yes | U.S. government public-domain PSD Open Data | USDA Foreign Agricultural Service, Production, Supply and Distribution (PSD). |
| api.fiscaldata.treasury.gov | yes, with limits | Open, 'free, without restriction' (commercial and non-commercial). Conditions: None beyond courtesy rate; use a User-Agent. Checked 2026-12-06 (fiscaldata.treasury.gov/api-documentation/). | Credit api.fiscaldata.treasury.gov and link to the original upstream API/dataset. |
| api.gdeltproject.org | yes | Unrestricted use incl. commercial, no fee; redistribution allowed. Conditions: Cite GDELT and link https://www.gdeltproject.org/ wherever data is shown or redistributed; keep polling modest (API may throttle). Checked 2026-12-06 (www.gdeltproject.org/about.html). | Required: citation of the GDELT Project with a link to https://www.gdeltproject.org/ |
| api.imd.gov.in | yes, with limits | IMD public API is account- and key-gated. RTI IMETD/R/E/25/00381 states APIs are without charges for non-commercial use only. Public-display and redistribution rights were recorded as validated for the original project this code derives from; not re-checked for this repository. | Data source: India Meteorological Department. Link https://api.imd.gov.in/public/api_reference.html and the official product page. |
| api.imf.org | yes, with limits | IMF Copyright and Terms: Data may be downloaded, copied, published, distributed and used with conditions; commercial reuse needs permission. Limits: 'prohibits bulk download of information by automated technology without explicit permission'; AI/LLM training prohibited without permission; APIs not mentioned. … | Source: International Monetary Fund, <Database Name>, <link to the dataset>; state material changes |
| api.open-meteo.com | yes, with limits | CC BY 4.0 data; the free API is for non-commercial use only (terms and licence pages read 2026-12-25, open-meteo.com/en/terms and /en/licence). Limits: under 10,000 calls/day, 5,000/hour, 600/min, per IP and application. Conditions: asked by the 구경 screen for the shown place only, cached 10 minutes, coordinates rounded to two decimals; the weather code is translated into Korean words, which the screen says | A link to https://open-meteo.com/ next to the data ('Weather data by Open-Meteo.com'), a link to the CC BY 4.0 licence, and a note of changes; shown on the 구경 screen |
| api.riksbank.se | yes | Free of charge; no formal licence text found. Limits: Unregistered: 5 calls/min and 1,000/day per IP; registered key: 200 calls/min, 30,000/week (official FAQ via search snippet). Conditions: Register a free subscription key (Ocp-Apim-Subscription-Key header) and stay within limits; credit Sveriges Riksbank; Riksbank … | Source: Sveriges Riksbank (Swedish FAQ: 'Kalla: Sveriges riksbank') |
| api.safecast.org | yes | CC0 (public domain). Limits: none published; no account/key needed. Conditions: Keep polling light; use bulk CSV dump for large pulls. Safecast name/logo is a registered trademark (not data). Checked 2026-12-06 (safecast.org/data/). | Safecast; link to the measurement/API response. |
| api.siat.stat.uz | yes | CC BY 4.0 (stat.uz site footer and ODI open-data certificate); a link to www.stat.uz is required | Source: National Statistics Committee of the Republic of Uzbekistan, www.stat.uz (CC BY 4.0). Link https://stat.uz. |
| api.statistiken.bundesbank.de | yes | ESCB statistics reuse policy: free reuse, source quoted. Conditions: Quote the source; do not modify data or metadata; public series only; third-party data excluded. Checked 2026-12-06 (www.bundesbank.de/en/homepage/user-information/terms-of-use-regarding-the-reuse-of-escb-statistics-621188). | Source: ECB statistics / cite Bundesbank as source |
| api.stlouisfed.org | yes, with limits | FRED API Terms of Use (custom). Limits: Fed may set/change bandwidth and transaction limits at any time; no numeric limit in the terms. Conditions: Use your own API key; show the non-endorsement notice; copyrighted third-party series (marked 'Copyright' in notes) need owner permission beyond personal use; do not … | App must show: 'This product uses the FRED(R) API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.' |
| api.ted.europa.eu | yes | EU reuse policy (Decision 2011/833/EU; CC BY 4.0 generally) - TED-specific licence text not retrieved. Limits: TED Fair Usage Policy applies; Search API usable anonymously; numeric limits on developers' corner / docs.ted.europa.eu (not retrieved). Conditions: Respect the TED fair-usage policy and API limits; technical … | not verified (EU reuse: acknowledge source) |
| api.unhcr.org | yes | CC BY 4.0 (UNHCR Refugee Population Statistics Database; Operational Data Portal also CC BY 4.0). Limits: API open, no credentials; UNHCR may modify/discontinue the API or terminate access; no numeric limits seen. Conditions: Credit 'UNHCR Refugee Population Statistics Database'; third-party-sourced datasets may carry … | UNHCR Refugee Population Statistics Database (link the dataset terms URL when sharing) |
| api.weather.gc.ca | yes | ECCC Data Server End-use Licence; Government of Canada open data | Environment and Climate Change Canada (ECCC) weather alerts via MSC GeoMet (https://api.weather.gc.ca/). |
| api.weather.gov | yes | Public domain; open data free for any purpose. Limits: Unpublished limit; retry after ~5 s; User-Agent REQUIRED (e.g. '(site, contact email)'); NWS may block abusive IPs. Conditions: Send an identifying User-Agent with contact; align polling with update cycles; limit retries; do not present data as official after … | Credit api.weather.gov and link to the original upstream API/dataset. |
| api.worldbank.org | yes | World Development Indicators are licensed under CC BY 4.0. UNESCO UIS indicators mirrored through WDI also require the UIS attribution stated in the public source documentation. | World Bank Open Data. For education indicators: UNESCO Institute for Statistics via World Bank WDI; include the UIS source URL and extraction date. |
| archive-api.open-meteo.com | yes, with limits | CC BY 4.0 data; API free for non-commercial use only. Limits: Free tier: <10,000 calls/day, 5,000/hour, 600/min (some pages also list 300,000/month); per IP; may block misuse. Conditions: Non-commercial only (private/non-profit sites without ads/subscriptions, personal home automation OK); credit Open-Meteo; stay … | Attribution to Open-Meteo required under CC BY 4.0 |
| arxiv.org | yes | Metadata CC0 1.0; e-prints carry their own licences. Limits: No more than one request every 3 seconds, single connection, across all machines you control. Conditions: Max 1 request / 3 s with one connection; do not store or serve PDFs/source files unless the licence permits; do not imply arXiv endorsement; do not … | Credit arxiv.org and link to the original upstream API/dataset. |
| atbackend.sipri.org | yes, with limits | SIPRI website terms: data may be freely downloaded, cited and used for statistical/analytical purposes under fair use; commercial use needs a licence. Limits: automated access not addressed; SIPRI may deny access without notice. Conditions: Non-commercial analytical use with due reference; do not reproduce >10% of a … | 'Information from the Stockholm International Peace Research Institute (SIPRI)' with URL |
| auth.opensky-network.org | yes, with limits | OpenSky data licence: non-profit research, non-profit education, internal commercial testing, government purposes; API docs: 'research and non-commercial purposes'. Limits: Daily credit quotas: anonymous 400, standard 4,000, active feeder 8,000, licensed 14,400/hour; 429 with X-Rate-Limit-Retry-After-Seconds; OAuth2 … | Citation of OpenSky (Schaefer et al.) in publications |
| cdn.tsetmc.com | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit cdn.tsetmc.com and link to the original upstream API/dataset. |
| celestrak.org | yes | Free public data; usage policy (no licence text); no attribution requirement stated. Limits: GP data updates every 2 h (SupGP 2 h minimum, EOP daily, space weather 3 h); do not query directory pages more than once/hour; stop all requests >=15 min after a 500/503 and on any non-200; request gzip/brotli; prefer CSV over … | Orbit elements from CelesTrak; link to celestrak.org. |
| cmr.earthdata.nasa.gov | yes | NASA full and open data policy (no restrictions on use) - from search snippets of earthdata.nasa.gov; the policy page itself returned HTTP 403 to the fetcher. Limits: CMR enforces unpublished throttling (HTTP 429 'rate exceeded' reported on the Earthdata forum); no official numeric limit found; CMR docs warn about … | NASA Earthdata Common Metadata Repository (CMR); credit the dataset (NSIDC ICESat-2 ATL13 and ATL06). |
| comtradeapi.un.org | yes | UN Comtrade licence agreement (custom); free tier requires registration/subscription key. Limits: free-tier call/record caps exist (sources conflict; not verified); usage monitored for fairness; re-dissemination of data as-is (e.g. via API/file download) restricted. Conditions: Register for a free key; … | Cite the data source as 'UN Comtrade' |
| comtradeplus.un.org | yes | UN Comtrade licence agreement (custom); free tier requires registration/subscription key. Limits: free-tier call/record caps exist (sources conflict; not verified); usage monitored for fairness; re-dissemination of data as-is (e.g. via API/file download) restricted. Conditions: Register for a free key; … | Cite the data source as 'UN Comtrade' |
| currency-api.pages.dev | yes | CC0-1.0. Limits: No rate limits (per README); README asks clients to implement a fallback (cdn.jsdelivr.net primary, currency-api.pages.dev fallback). Conditions: Use the jsDelivr URL as primary and pages.dev as fallback as the maintainer requests; data is aggregated from third-party sources, accuracy not guaranteed. … | Credit the fawazahmed0 currency-api for daily USD reference tables in the World Lens and as a fallback for unreliable Yahoo FX quotes. |
| data-api.ecb.europa.eu | yes, with limits | ESCB statistics reuse policy: free reuse if source is quoted. Conditions: Quote the source ('Source: ECB statistics'); do not modify statistics or metadata; public series only; third-party data needs originator permission; follow ECB/NCB disclaimers. Checked 2026-12-06 … | Source: ECB statistics |
| data.api.abs.gov.au | yes | CC BY 4.0 (excludes logos, microdata, third-party content). Conditions: Credit ABS; exclusions: microdata, logos, third-party content. Checked 2026-12-06 (www.abs.gov.au/website-privacy-copyright-and-disclaimer). | Attribute the Australian Bureau of Statistics (see 'Attributing ABS material') |
| data.apps.fao.org | yes | FAOSTAT CC-BY; attribution to FAO required | FAO. FAOSTAT. https://www.fao.org/faostat/ |
| data.ecb.europa.eu | yes, with limits | ESCB statistics reuse policy: free reuse if source is quoted. Conditions: Quote the source ('Source: ECB statistics'); do not modify statistics or metadata; public series only; third-party data needs originator permission; follow ECB/NCB disclaimers. Checked 2026-12-06 … | Source: ECB statistics |
| data.humdata.org | yes | Per-dataset licence (CC BY, CC BY-IGO, CC BY-SA, ODbL, CC0, other); HAPI governed by HDX/HAPI Terms of Service. Limits: HAPI: moderate to about 1 request/second; app identifier required; no account needed; OCHA may log API calls. Conditions: Check each dataset's licence field; credit the data owner; HAPI app … | Per dataset licence (CC BY: credit, link licence, indicate changes) |
| data.opensanctions.org | yes, with limits | CC BY-NC 4.0 (non-commercial); commercial use needs a Screening/Reseller licence. Conditions: Personal, non-commercial use only; do not use for commercial screening or redistribute in products; attribute OpenSanctions; underlying sources may carry their own terms. Checked 2026-12-06 (www.opensanctions.org/licensing/). | Credit OpenSanctions and link to the source dataset; use only for non-commercial personal use. |
| data.sec.gov | yes | U.S. government public data; SEC terms apply | U.S. Securities and Exchange Commission (SEC) EDGAR. |
| data.snb.ch | yes, with limits | SNB copyright disclaimer: data may be saved/used for non-commercial purposes with source reference (wording seen on a snb.ch subdomain copy). Conditions: Non-commercial use with source reference; third-party series (e.g. FSO) need rights from the originator; SNB data not intended for financial transactions/benchmarks. … | Reference the source (SNB) |
| data.ssb.no | yes | CC BY 4.0 (SSB Public APIs and Licence pages) | Credit Statistics Norway (SSB), table 09654, monthly average pump prices in NOK per litre; identify FX conversion as a derived value and link the CC BY 4.0 licence. |
| data.stats.gov.cn | yes | NBS Terms of Service section III permits statistical data download and use, with NBS attribution (https://www.stats.gov.cn/english/nbs/200701/t20070104_59236.html; checked 2026-10-24). Saved-response extraction only; canonical publication remains blocked by missing source clocks. No authenticated download, … | Quoted from the website of the National Bureau of Statistics: www.stats.gov.cn. Retain the National Data source URL and exact indicator reference. |
| data.trade.gov | yes | ITA Data API Terms of Service (custom); US Government data. Limits: Unspecified; ITA may limit/block calls. Conditions: Show the non-endorsement notice; do not modify ITA content or imply endorsement; CSL is not a substitute for due diligence; may be terminated at ITA's discretion. Checked 2026-12-06 … | This product uses the International Trade Administration's Data API but is not endorsed or certified by the International Trade Administration. Verify listings against the Federal Register and the issuing agency. |
| data.unhcr.org | yes | ODP footer states datasets are CC BY 4.0 (observed 2026-10-19). | UNHCR Operational Data Portal; link the situation and CC BY 4.0. KoreaMonitor normalizes and derives the view. No UNHCR endorsement. |
| data.weather.gov.hk | yes, with limits | HKO conditions of use: non-commercial reproduction free (no selling or exchanging for gain); commercial use needs written authorisation; data.gov.hk terms allow commercial with attribution. Conditions: Personal non-commercial use fine; credit HKO; do not sell/exchange the materials. Checked 2026-12-06 … | Acknowledge the Government/HKO as IP owner; reproduce the IP notice |
| datacatalogfiles.worldbank.org | yes | Worldwide Governance Indicators: Creative Commons Attribution 4.0 (CC BY 4.0). | World Bank Worldwide Governance Indicators, 2026 release, data year 2025. Link the original bulk release recorded in each prior payload. |
| dtmapi.iom.int | yes, with limits | IOM DTM Terms and Conditions (custom): 'Materials may be viewed, downloaded, and printed for non-commercial use only'; no resale, redistribution or derivative works. Conditions: Register for a subscription key; private non-commercial display only; credit DTM with the required line; extraction/reproduction/distribution … | 'International Organization for Migration (IOM), [month, year], Displacement Tracking Matrix (DTM)' + URL; API citation: 'International Organization for Migration (IOM). Accessed on [date]. DTM API. Displacement … |
| download.geonames.org (bundled extract) | yes | GeoNames gazetteer, CC BY 4.0. Only an extract is bundled: `scripts/data/outbreak-places.json` (cities of at least 100,000 people and first-level regions, rebuilt by `scripts/build-outbreak-places.mjs` from cities15000.txt and admin1CodesASCII.txt). Used offline by `scripts/lib/alert-gazetteer.mjs` to place alerts at a named city or region. Conditions: Credit GeoNames and link the licence; state changes if the data is altered. Recorded 2026-12-19. | Place names: GeoNames (geonames.org), CC BY 4.0. Shown in the alert list footer and in `src/config/data-credits.ts`. |
| earth-search.aws.element84.com | yes | Free-to-use STAC API; Sentinel data under Copernicus free, full and open terms. Conditions: Search-only STAC catalog queries; data is free/open; stay polite. Checked 2026-12-06 (registry.opendata.aws/sentinel-2-l2a-cogs/); from search summaries of the official page. | Element84 Earth Search; preserve the collection license and link to the item. |
| earthobservatory.nasa.gov | yes | NASA full and open data policy (no restrictions on use) - from search snippets of earthdata.nasa.gov; the policy page itself returned HTTP 403 to the fetcher. Limits: CMR enforces unpublished throttling (HTTP 429 'rate exceeded' reported on the Earthdata forum); no official numeric limit found; CMR docs warn about … | Credit earthobservatory.nasa.gov and link to the original upstream API/dataset. |
| earthquake.usgs.gov | yes | U.S. Public Domain (USGS-authored); some third-party items copyrighted. Conditions: Credit USGS; do not use USGS identifier in a way implying endorsement. Checked 2026-12-06 (www.usgs.gov/information-policies-and-instructions/copyrights-and-credits). | Credit requested: 'U.S. Geological Survey' / 'Department of the Interior/USGS' |
| ec.europa.eu | yes, with limits | CC BY 4.0 for editorial content; Eurostat statistical data reusable commercially and non-commercially with acknowledgement (Decision 2011/833/EU). Conditions: Acknowledge the source. Non-commercial-only exceptions: data from non-Eurostat sources, co-publications, data for countries outside EU/EFTA/candidates, some … | Acknowledge Eurostat/European Commission as source and indicate changes; datasets cited by DOI/title+link |
| efts.sec.gov | yes | U.S. government public data; SEC terms apply | U.S. Securities and Exchange Commission (SEC) EDGAR full-text search. |
| energy.ec.europa.eu | yes, with limits | CC BY 4.0 for editorial content; Eurostat statistical data reusable commercially and non-commercially with acknowledgement (Decision 2011/833/EU). Conditions: Acknowledge the source. Non-commercial-only exceptions: data from non-Eurostat sources, co-publications, data for countries outside EU/EFTA/candidates, some … | Acknowledge Eurostat/European Commission as source and indicate changes; datasets cited by DOI/title+link |
| eonet.gsfc.nasa.gov | yes | NASA full and open data policy (no restrictions on use) - from search snippets of earthdata.nasa.gov; the policy page itself returned HTTP 403 to the fetcher. Limits: CMR enforces unpublished throttling (HTTP 429 'rate exceeded' reported on the Earthdata forum); no official numeric limit found; CMR docs warn about … | Credit eonet.gsfc.nasa.gov and link to the original upstream API/dataset. |
| eur-lex.europa.eu | yes, with limits | Legal documents reusable for commercial or non-commercial purposes (Decision 2011/833/EU); editorial content and consolidated texts CC BY 4.0; metadata CC0 1.0. Conditions: Credit EUR-Lex/EU; third-party rights and industrial-property items (e.g. International Accounting Standards) excluded; EUR-Lex logo needs … | Acknowledge the source and indicate changes (CC BY 4.0 material); none for CC0 metadata |
| export.arxiv.org | yes | Metadata CC0 1.0; e-prints carry their own licences. Limits: No more than one request every 3 seconds, single connection, across all machines you control. Conditions: Max 1 request / 3 s with one connection; do not store or serve PDFs/source files unless the licence permits; do not imply arXiv endorsement; do not … | Credit export.arxiv.org and link to the original feed publisher. |
| ezamowienia.gov.pl | yes | Platform API Regulamin (terms); no explicit open licence found. Limits: Free, no access application needed for BZP webservice; PDF regulations not read in full. Conditions: Follow the API Regulamin (Attachment 3 describes BZP integration); keep polling low-frequency. Checked 2026-12-06 … | Credit ezamowienia.gov.pl and link to the original upstream API/dataset. |
| factchecktools.googleapis.com | yes | Google API Terms of Service. Limits: API key required for Claim Search; quotas not stated on page. Conditions: Use own API key; comply with Google API ToS; show the dataCommons contribution notice if the data is displayed. Checked 2026-12-06 (developers.google.com/fact-check/tools/api). | Clients must tell users that the client contributes data to dataCommons (per Google page) |
| fdw.fews.net | yes | Custom use and attribution policy (no named open licence). Conditions: Use only Public-tier data; attribute per metadata; no endorsement claims; third-party records follow the primary source's policy. Checked 2026-12-06 (help.fews.net/fdp/data-and-information-use-and-attribution-policy); from search summaries of the … | Attribute as indicated in the metadata included with each data record; do not imply FEWS NET endorsement or use its logos |
| feeds.finra.org | yes, with limits | Custom website terms of use. Limits: Terms bar bulk copying, scraping/data-mining tools and circumventing request-volume limits; RSS feeds are not addressed. Conditions: Only consume the published RSS feed at low frequency (daily is fine); do not scrape the HTML site; personal non-commercial/professional use only; no … | Financial Industry Regulatory Authority (FINRA); link to the original notice. |
| feodotracker.abuse.ch | yes, with limits | CC0 for Feodo Tracker, SSL Blacklist, YARAify. Limits: Terms prohibit high-volume automated access; query and export volume limited to what is reasonable for non-commercial use; platform access is for authenticated users (auth.abuse.ch). Conditions: Use an auth key if the endpoint requires it; poll rarely (daily); … | Credit feodotracker.abuse.ch and link to the original upstream API/dataset. |
| files.ember-energy.org | yes | CC BY 4.0 (Ember dataset) | Ember; link to the Ember dataset and preserve its license notice. |
| finnhub.io | yes | Commercial ToS; personal plan for non-professional use. Limits: Plan-based API limits plus a 30 calls/second cap; no redistribution or sharing of data or derived results with third parties. Conditions: Use your own API key on a plan that permits personal use; non-professional only; do not share/redistribute data; … | Credit finnhub.io and link to the original upstream API/dataset. |
| firms.modaps.eosdis.nasa.gov | yes | NASA open data policy: free and open, CC0 unless an item is marked with a restriction. Limits: MAP_KEY required; 5000 transactions per 10-minute interval (multi-day requests count as several). Conditions: Free MAP_KEY; stay within 5000 transactions/10 min; acknowledge NASA FIRMS where data is displayed. Checked … | Credit NASA FIRMS and link to the original upstream API or dataset. |
| fiscaldata.treasury.gov | yes, with limits | Offered free, without restriction (commercial or non-commercial). Conditions: Use GET requests only. Checked 2026-12-06 (fiscaldata.treasury.gov/api-documentation/). | Credit fiscaldata.treasury.gov and link to the original upstream API/dataset. |
| fred.stlouisfed.org | yes | FRED API Terms of Use. Limits: Bandwidth/transaction limits may be imposed at any time; no unreasonable bandwidth; cannot replicate the FRED website experience. Conditions: Own API key; show the required notice in the product; for third-party copyrighted series (e.g. OECD-sourced) only personal use unless owner … | App must prominently display: 'This product uses the FRED(R) API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.' |
| freeipapi.com | yes | Custom terms; free plan. Limits: Free: 10 requests per 10 s, max 60 requests/minute; abuse or limit bypass may lead to suspension. Conditions: Stay under 60 requests/minute; no limit circumvention. Checked 2026-12-06 (freeipapi.com/terms); from search summaries of the official page. | Credit freeipapi.com and link to the original upstream API/dataset. |
| geoserver.cwfif.nrcan.gc.ca | yes | Open Government Licence - Canada; redistribution granted (copy, modify, publish, distribute, including commercial use) with attribution | Canadian Forest Service. Canadian Wildland Fire Information System (CWFIS), Natural Resources Canada, Canadian Forest Service, Northern Forestry Centre, Edmonton, Alberta. https://cwfis.cfs.nrcan.gc.ca. Contains … |
| geospatial-usace.opendata.arcgis.com | yes | Public domain (US Gov work); older data.gov record lists USA.gov public domain label. Conditions: Dataset is a publicly-releasable DoD product; some sites are omitted for security. Checked 2026-12-06 (catalog.data.gov/dataset/military-installations-ranges-and-training-areas). | Credit geospatial-usace.opendata.arcgis.com and link to the original upstream API/dataset. |
| gibs.earthdata.nasa.gov | yes | NASA open data policy (free and open). Conditions: Acknowledge GIBS/LANCE/ESDIS in the UI or docs; imagery provided 'as is'. Checked 2026-12-06 (www.earthdata.nasa.gov/earth-observation-data/data-use-policy); from search summaries of the official page. | We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS). |
| globalenergymonitor.org | yes | CC BY 4.0 for published datasets unless the dataset page states otherwise | Global Energy Monitor; link to the dataset page. |
| gml.noaa.gov | yes | NOAA GML/CCGG Data Policy (public data, credit expected; US Gov work). Conditions: Credit GML and cite the dataset; the policy asks to be informed for publications (co-authorship norm) - not relevant to a personal dashboard. Checked 2026-12-06 (www.gml.noaa.gov/ccgg/data/datause.html); from search summaries of the … | 'Data/Image provided by NOAA Global Monitoring Laboratory, Boulder, Colorado, USA' plus dataset citation (e.g. DOI 10.15138/yaf1-bk21 for Mauna Loa CO2) |
| gpsjam.org | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit gpsjam.org and link to the original upstream API/dataset. |
| gtaupdate.com | yes, with limits | Reuse permission was recorded on 2026-08-21 for the original project this code derives from; not confirmed for this repository. The private grant is not stored in this public repository. Production activation remains separately blocked on official TPS/TFS upstream provenance and the safety, cadence, capacity, and product acceptance gates in issue #7012. | GTA Update (unofficial third-party TPS/TFS dispatch mirror; not official, not verified, entertainment-only per publisher). Used with permission. Production disabled pending upstream provenance and product activation. … |
| hapi.humdata.org | yes | HAPI Terms of Service; dataset licences vary per source dataset (no single named licence). Limits: About 1 request per second requested; max 10,000 entries per call; 'app identifier' parameter required; no account needed. Conditions: Send the app_identifier (base64 of app name + email); keep ~1 req/s; do not interfere … | not stated (disclaimer: data does not reflect OCHA/UN opinion or endorsement) |
| hormuz.data-tracking.net | yes | Documented public API, no key (https://hormuz.data-tracking.net/api-docs, reviewed 2026-10-29): data reusable including commercially under CC BY 4.0 with attribution to hormuz.data-tracking.net; republished UKMTO incident reports stay under the Open Government Licence v3.0. The publisher refreshes every 30 minutes and … | UK Maritime Trade Operations (https://www.ukmto.org/recent-incidents), contains public sector information licensed under the Open Government Licence v3.0; republished by hormuz.data-tracking.net (CC BY 4.0). |
| hts.usitc.gov | yes | Harmonized Tariff Schedule of the United States, published by the US International Trade Commission; a US federal government work, not subject to copyright (17 U.S.C. 105) | Credit the USITC Harmonized Tariff Schedule and name the HTS release the rates come from. |
| ioda.inetintel.cc.gatech.edu | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit ioda.inetintel.cc.gatech.edu and link to the original upstream API/dataset. |
| ipinfo.io | yes | IPinfo ToS, End-User License for self-service plans. Conditions: Use your own token/plan; data only for personal use within your application; no resale or redistribution. Checked 2026-12-06 (ipinfo.io/terms-of-service). | Credit ipinfo.io and link to the original upstream API/dataset. |
| jrj.sh.gov.cn | yes | Shanghai Financial Portal copyright statement section 2 (https://jrj.sh.gov.cn/BQSM/index.html), reviewed 2026-10-24. Numeric facts and publication metadata only; retain the credited underlying source. No article prose or third-party media redistribution. | People’s Bank of China, republished by Shanghai Financial Portal. Link to the dated https://jrj.sh.gov.cn/SCGK194/ report. |
| markets.newyorkfed.org | yes | Non-exclusive licence to use, copy, distribute, modify content for personal or business purposes. Limits: Automated access allowed provided it does not disable, damage or interfere with the site. Conditions: Do not impair the site; modified content must be labelled and not attributed to NY Fed; keep reference-rate … | '(c) [year] Federal Reserve Bank of New York' plus reference to the Terms of Use; reference rates need specific notices |
| mausam.imd.gov.in | yes, with limits | Public IMD sea-area and coastal bulletin pages, parsed without an account or key. The RTI IMETD/R/E/25/00381 non-commercial-only terms recorded for the IMD API apply to these pages too. Public-display and redistribution rights were recorded as validated for the original project this code derives from; not re-checked for this repository. | Data source: India Meteorological Department. Link the official marine/coastal bulletin page. |
| news.usni.org | yes, with limits | All rights reserved. Limits: Republishing needs prior written consent; fetch of terms page returned 403. Conditions: Only read headlines/short excerpts from the RSS feed with a link back; do not republish full articles; the fleet-tracker structured extraction is not covered by any permission found. Checked 2026-12-06 … | credit USNI News |
| noaadata.apps.nsidc.org | yes | Free; NASA data policy (CC0 for NASA-led mission data unless marked); most NSIDC data open access. Conditions: Cite the dataset in documentation; check product-specific restrictions. Checked 2026-12-06 (nsidc.org/about/data-use-and-copyright); from search summaries of the official page. | National Snow and Ice Data Center (NSIDC); link to the dataset. |
| nsidc.org | yes | Free; most data open; NASA data policy for DAAC data. Conditions: Cite dataset; check product-specific restrictions. Checked 2026-12-06 (nsidc.org/about/data-use-and-copyright). | National Snow and Ice Data Center (NSIDC); link to the dataset. |
| nvd.nist.gov | yes | Public domain (US Federal Government work) | This product uses the NVD API but is not endorsed or certified by the NVD. |
| ocds-api.etenders.gov.za | yes | ODC PDDL (public domain) per Open Contracting Data Registry. Conditions: Data is voluntary and incomplete; be gentle with request rate. Checked 2026-12-06 (data.etenders.gov.za/Home/LearnMore). | Credit ocds-api.etenders.gov.za and link to the original upstream API/dataset. |
| ogcapi.bgs.ac.uk | yes | BGS mineral statistics terms; attribution required; redistribution restricted | British Geological Survey (BGS) World Mineral Production; credit BGS and link to https://www.bgs.ac.uk/mineralsuk/statistics/world-mineral-statistics/. |
| oilprice.com | yes, with limits | All rights reserved; personal non-commercial use only. Limits: Section 10(b) bans robots/spiders/automatic devices to monitor or copy pages without written permission; RSS not addressed. Conditions: Use only the public RSS feed, store titles/links, do not scrape article pages (energy-intelligence seeder must not fetch … | keep attribution/proprietary notices |
| onemileatatime.com | yes, with limits | All rights reserved. Limits: Automated tools (bots, spiders, scrapers) not allowed without prior permission; RSS not addressed. Conditions: Use only the published RSS feed (headline + link), not HTML scraping; no solicitation using retrieved data. Checked 2026-12-06 (onemileatatime.com/terms-of-use/). | Credit onemileatatime.com and link to the original upstream API/dataset. |
| open.iub.gov.lv | yes | CC0 (Public Domain). Conditions: From 2026 files are JSON-only on open.iub.gov.lv. Checked 2026-12-06 (www.iub.gov.lv/en/open-data). | Credit open.iub.gov.lv and link to the original upstream API/dataset. |
| opendap.earthdata.nasa.gov | yes | NASA open data policy (free and open, CC0 unless marked). Limits: Earthdata Login (free account/token) is required for most OPeNDAP access; no numeric limit found. Conditions: Use own Earthdata Login credentials/token via loadEnvFile; do not share the token; cite dataset DOI. Checked 2026-12-06 … | Acknowledge/cite dataset (e.g. the OMI/TROPOMI NO2 product DOI) |
| openapi.its.go.kr | yes, with limits | MOLIT ITS open API (key required). Limits: a key has a monthly call limit: eventInfo answered HTTP 401 with resultCode 4001 (monthly limit exceeded; raise it on the key's detail page after sign-in) on 2026-12-25. No number is published on the API page or the FAQ, and the 2021 manual (/file/opendata/openapi_manual.pdf) says only that there is no daily limit for now. Conditions: the site copyright policy protects MOLIT material; personal non-commercial copying is allowed, copying for use inside any organisation is not, commercial use needs prior agreement, and content must not be altered. Used for road CCTV positions (once a day) and one camera's signed stream address when the owner opens it; video plays directly from the ITS stream host and is not stored. Checked 2026-12-21 (www.its.go.kr/opendata/opendataList?service=cctv, /common/infoPolicyPage?service=copyrightPolicy). KoreaMonitor also reads the incident list (eventInfo, whole country in one request) on demand, at most once every five minutes while the incident screen is open (at most 8,928 a month), once every six hours after a quota answer, and not at all otherwise; the 2026-12-24 sample was one request. Same copyright policy applies; incident wording is shown as published. | 국토교통부 국가교통정보센터(ITS) |
| opendata.adsb.fi | yes, with limits | Personal, non-commercial use only; no licensing/sale/rental. Limits: Public endpoints: 1 request/second; repeated 4xx/429 can trigger temporary IP restriction. Conditions: Personal non-commercial use; max 1 req/s; attribute adsb.fi; no data resale. Checked 2026-12-06 (github.com/adsbfi/opendata). | Credit adsb.fi and link to its homepage |
| openmaps.gov.bc.ca | yes | Open Government Licence - British Columbia; redistribution granted (copy, modify, publish, distribute, including commercial use) with attribution | Contains information licensed under the Open Government Licence – British Columbia. BC Wildfire Service, Current Fire Locations (PROT_CURRENT_FIRE_PNTS_SP), Government of British Columbia. … |
| opensky-network.org | yes, with limits | OpenSky terms/data licence: non-profit research, education, internal testing, government; commercial needs a licence. Limits: Credit-based; HTTP 429 with retry-after when exhausted; anonymous quota is small (figures unverified: ~400/day anonymous, 4000 registered). Conditions: Non-commercial only; prefer a registered … | cite OpenSky when publishing (not verified) |
| otx.alienvault.com | yes, with limits | OTX End-User Agreement: free for non-commercial use. Limits: No official numeric limit; agreement bars copying/downloading portions of OTX beyond intended use and sharing private indicators. Conditions: Own OTX API key; non-commercial; do not redistribute private pulses; poll sparingly. Checked 2026-12-06 … | Credit otx.alienvault.com and link to the original upstream API/dataset. |
| ourworldindata.org | yes | CC BY 4.0 for the dataset unless the dataset page states otherwise | Our World in Data; link to the dataset page. |
| overpass-api.de | yes | Open Database License (ODbL) 1.0; Overpass API fair-use policy. Conditions: one bulk query per week with an identifying User-Agent; attribute OpenStreetMap contributors and share-alike any published derived database. Checked 2026-12-06. | © OpenStreetMap contributors (ODbL); link to https://www.openstreetmap.org/copyright. |
| owid-public.owid.io | yes | CC BY 4.0 for the dataset unless the dataset page states otherwise | Our World in Data; link to the dataset page. |
| phys.org | yes, with limits | All rights reserved; personal non-commercial use. Limits: Terms do not mention scraping/RSS; republication needs written permission; no AI/ML training use. Conditions: Consume the public RSS feed only (headline + link); do not republish full articles. Checked 2026-12-06 (sciencex.com/help/terms/). | credit Phys.org and link to the original article |
| planetarycomputer.microsoft.com | yes | Supplemental Terms for Planetary Computer previews; per-dataset licences (e.g. Sentinel-2) differ. Limits: STAC metadata API needs no account; data assets need an expiring SAS token; tokens are personal, non-transferable; rate limiting applies, subscription key optional. Conditions: Obtain tokens via the official … | Microsoft Planetary Computer; credit "Contains modified Copernicus Sentinel data" or "Landsat imagery courtesy of the U.S. Geological Survey" and link to the item. |
| pncp.gov.br | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit pncp.gov.br and link to the original upstream API/dataset. |
| population.un.org | yes | UN World Population Prospects 2024 is licensed under CC BY 3.0 IGO. | United Nations, Department of Economic and Social Affairs, Population Division (2024). World Population Prospects 2024. |
| public-api.prozorro.gov.ua | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit public-api.prozorro.gov.ua and link to the original upstream API/dataset. |
| publications.europa.eu | yes | CC BY 4.0 for editorial content; reuse policy per Commission Decision 2011/833/EU (not mentioned on the page); EUR-Lex has its own notice. Limits: No SPARQL/Cellar access rules on the page; contact op-copyright@publications.europa.eu for CELLAR reuse. Conditions: Credit the EU; fair-use polling of the SPARQL endpoint … | Credit the EU as source and note modifications |
| publicreporting.cftc.gov | yes | U.S. government public data; endpoint terms apply | U.S. Commodity Futures Trading Commission (CFTC), Commitments of Traders. |
| qevdnlpgjxpwusesmtpx.supabase.co | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit qevdnlpgjxpwusesmtpx.supabase.co and link to the original upstream API/dataset. |
| query.wikidata.org | yes | Creative Commons CC0 1.0 Universal | Wikidata structured data is CC0. Credit Wikidata and link each reused entity identifier as a best practice. |
| radnet.epa.gov | yes | U.S. government public data; EPA terms apply | U.S. Environmental Protection Agency (EPA) RadNet. |
| reliefweb.int | yes | ReliefWeb Terms & Conditions; most content owned by contributing partners. Limits: Pre-approved appname required on every request (enforced from 1 November 2025); limit parameter max 1000; calls may be logged. Conditions: Register an appname; poll modestly; link to original source; do not republish partner content … | Respect source publishers' rights; credit ReliefWeb and original source (exact wording not found) |
| rsmcnewdelhi.imd.gov.in | yes | Official RSMC New Delhi visualization pages cited for attribution and source links, not scraped. | Data source: India Meteorological Department / RSMC New Delhi. Link https://rsmcnewdelhi.imd.gov.in/. |
| sanctionslist.fcdo.gov.uk | yes | Open Government Licence v3.0 | Credit the UK Foreign, Commonwealth & Development Office and link to the UK Sanctions List. |
| sanctionslistservice.ofac.treas.gov | yes | US Gov work; public sanctions data. Limits: OFAC: scheduled downloads of list files are the expected practice; the free search tool must not be driven by automated systems; only GET requests for file retrieval. Conditions: Download list files / delta files via SLS URLs (GET), not the search UI; send User-Agent. … | Credit sanctionslistservice.ofac.treas.gov and link to the original upstream API/dataset. |
| scsanctions.un.org | yes | Public consolidated list; source terms apply | Credit and link to the UN Security Council Consolidated List. |
| sdmx.ilo.org | yes | ILOSTAT datasets and metadata published from 3 May 2023 are licensed under CC BY 4.0. | International Labour Organization, ILOSTAT database; include the dataset and extraction date. |
| sdmx.oecd.org | yes, with limits | CC BY 4.0 by default for content published from 1 July 2024; earlier data under terms similar to CC BY 4.0 (commercial and non-commercial). Limits: API rate limit reported as 20 queries/min and 60 data downloads/hour (raised from 20); exceeding it triggers a temporary block; no VPN/anonymised traffic; cache and use … | Credit the OECD (CC BY 4.0 attribution) and indicate changes |
| sealevel.nasa.gov | yes | NASA open data policy (free and open, CC0 unless marked); NASA media guidelines for imagery. Conditions: Credit NASA; fetch daily or less. Checked 2026-12-06 (www.earthdata.nasa.gov/earth-observation-data/data-use-policy). | Credit NASA/JPL (not verified for this site) |
| search.worldbank.org | yes, with limits | CC BY 4.0 for open datasets (some exceptions: ODbL, microdata licence, third-party/custom); the general website terms (non-datasets) allow non-commercial use only. Limits: API use must not be excessive or abusive (as judged by WBG); must use latest API version. Conditions: Attribute World Bank; no excessive requests; … | Appropriate credit and indication of changes; name the World Bank Group as source |
| services.nvd.nist.gov | yes | Public domain (US Federal Government work) | This product uses the NVD API but is not endorsed or certified by the NVD. |
| severeweather.wmo.int | yes | Information 'free for re-use by media or other websites'; no named open licence. Conditions: Credit the issuing national authority; do not imply WMO endorsement; each CAP alert may carry its originator's own conditions. Checked 2026-12-06 (severeweather.wmo.int/note.html). | Credit the issuing body (relevant RSMC, TCWC or NMHS); WMO name/logo cannot be used by third parties without authorisation |
| simpleflying.com | yes, with limits | All rights reserved; personal non-commercial use only. Limits: Scraping, auto-downloading and data mining are prohibited (section 15); RSS feeds may be used but not altered (section 7); no AI/ML use. Conditions: Use only the unmodified RSS feed; no HTML scraping; headline plus link; personal non-commercial. Checked … | Link and brand credit for reproduction |
| sliderule.slideruleearth.io | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Processed with SlideRule Earth (slideruleearth.io); credit NASA ICESat-2 ATL13 and ATL06 (NSIDC). |
| slideruleearth.io | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Processed with SlideRule Earth (slideruleearth.io); credit NASA ICESat-2 ATL13 and ATL06 (NSIDC). |
| stat.ripe.net | yes, with limits | RIPEstat Service Terms and Conditions (no open licence). Limits: No request cap, but register if more than 1,000 requests/day; max 8 concurrent requests per IP; set the sourceapp parameter. Conditions: Permitted purposes: network analysis, monitoring, debugging, research; commercial use needs written permission; no … | If publishing research from the service, credit the RIPE NCC and the original data source and email stat@ripe.net |
| stat.uz | yes | CC BY 4.0 (stat.uz site footer and ODI open-data certificate); a link to www.stat.uz is required | Source: National Statistics Committee of the Republic of Uzbekistan, www.stat.uz (CC BY 4.0). Link https://stat.uz. |
| stats.bis.org | yes, with limits | BIS statistics: use unrestricted provided BIS is named as source and no endorsement implied; general website terms allow non-commercial redistribution. Limits: APIs provided as-is; BIS may limit or suspend access (including by IP) in case of misuse; no numeric limit. Conditions: Cite BIS; do not imply endorsement; … | Name the BIS as the source (use the citation field in the data export menu) |
| storage.data.gov.my | yes | CC BY 4.0 per DOSM catalogue (Malay page); Malaysia Government Open Data Terms of Use 1.0 allow copying and commercial use with credit. Limits: DOSM says the catalogue is not available via API; use the download links. Conditions: Attribute DOSM; download monthly files only when they change. Checked 2026-12-06 … | Credit DOSM/the data owner and link to the terms |
| storage.googleapis.com | yes | GDELT terms: free for unlimited and unrestricted use (academic, commercial, governmental); redistribution allowed. Conditions: Cite the GDELT Project and link to gdeltproject.org wherever data is shown or redistributed. Checked 2026-12-06 (www.gdeltproject.org/about.html). | Must include a citation to the GDELT Project and a link to https://www.gdeltproject.org/ |
| tenders.go.ke | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit tenders.go.ke and link to the original upstream API/dataset. |
| tenders.procurement.gov.ge | yes | 'No Copyright' per Open Contracting Data Registry (retrieved Jan 2023). Limits: open API/bulk reported; none stated. Conditions: Do not imply endorsement; the registry entry is secondary and dated. Checked 2026-12-06 (data.open-contracting.org/en/publication/24). | do not imply the author endorses your use |
| thedocs.worldbank.org | yes | CC BY 4.0 for open datasets; Pink Sheet is World Bank commodity data (licence on the data catalog entry not read). Limits: avoid excessive/abusive request volume. Conditions: Credit the World Bank; fetch the monthly Excel file at most once a month. Checked 2026-12-06 (datacatalog.worldbank.org/public-licenses). | World Bank Group as source with indication of changes |
| thepointsguy.com | yes, with limits | All rights reserved; personal non-commercial use only. Limits: Robots, spiders, scrapers and similar tools need prior written permission; text and data mining and AI use prohibited; RSS not mentioned. Conditions: Only consume the published RSS feed (headline + link); no HTML scraping; no AI/ML processing of the … | Credit thepointsguy.com and link to the original upstream API/dataset. |
| thinkglobalhealth.github.io | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit thinkglobalhealth.github.io and link to the original upstream API/dataset. |
| tools.cdc.gov | yes | Most CDC information is public domain (not subject to copyright); CDC logo is not; content syndication requires registration (email, organisation, domain). Limits: Syndicated content may change without notice; usage guidelines at tools.cdc.gov (not read). Conditions: Cite CDC; do not use the CDC logo; follow … | Cite CDC as the source |
| travel.state.gov | yes | State Department content generally public domain; only State Department photos are public domain on this site, other photos copyrighted. Conditions: Use advisory text only, do not reuse copyrighted photos or seals/logos; link to the source. Checked 2026-12-06 … | Credit travel.state.gov and link to the original upstream API/dataset. |
| ucdp.uu.se | yes | CC BY 4.0 (UCDP Dataset Download Center) | Credit UCDP and cite the UCDP Candidate Events Dataset; link to https://ucdp.uu.se/downloads/. |
| ucdpapi.pcr.uu.se | yes | CC BY 4.0. Limits: API token and daily request cap not confirmed (docs at ucdp.uu.se/apidocs not read). Conditions: Cite the dataset publications; respect any API token and daily cap shown in the UCDP API docs. Checked 2026-12-06 (ucdp.uu.se/downloads/); from search summaries of the official page. | Cite the publications listed with each dataset |
| unstats.un.org | yes, with limits | UN terms of use: personal, non-commercial use. Conditions: Personal non-commercial use and acknowledgement. Commercial reuse needs UN permission. Checked 2026-12-06 (www.un.org/en/about-us/terms-of-use); from search summaries of the official page. | Credit United Nations as source |
| urlhaus-api.abuse.ch | yes | Free under fair-use principles; separate data licence not stated on API page. Limits: Auth-Key required (free); dumps regenerate every 5 minutes, do not fetch more often. Conditions: Free Auth-Key from the abuse.ch portal; fair use; commercial or for-profit use may need a paid subscription; no more than one fetch per … | Credit urlhaus-api.abuse.ch and link to the original upstream API/dataset. |
| wabi-europe-north-b-api.analysis.windows.net | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit wabi-europe-north-b-api.analysis.windows.net and link to the original upstream API/dataset. |
| web-api.tp.entsoe.eu | yes | ENTSO-E Terms of Use; some data on a Free Re-use list. Limits: Security token required; about 400 requests/min. Conditions: Register, request RESTful API access, use your own token. Re-publication limited to data on the Free Re-use list; personal display is the intended API use. Checked 2026-12-06 … | ENTSO-E Transparency Platform; link to the returned dataset. |
| wits.worldbank.org | yes | UNCTAD TRAINS tariff data served through the World Bank WITS API; redistribution to paying API customers confirmed by the owner on 2026-10-10 | Credit UNCTAD TRAINS and World Bank WITS, and link to the WITS query behind each rate. |
| ws.cso.ie | yes | CC BY 4.0. Conditions: Attribution; CSO logo not for commercial or misleading use. Checked 2026-12-06 (www.cso.ie/en/aboutus/whoweare/copyrightpolicy). | Acknowledge CSO, e.g. Contains Irish Public Sector Data licensed under CC BY 4.0 |
| www.afro.who.int | yes, with limits | WHO publications CC BY-NC-SA 3.0 IGO; web content for research or private study, not commercial. Conditions: Non-commercial only; credit WHO; no endorsement implied. Checked 2026-12-06 (www.who.int/about/policies/publishing/copyright). | Credit WHO as source |
| www.alphavantage.co | yes, with limits | Custom ToS, free API key for non-commercial use. Limits: Free tier 25 requests/day, 5 per minute. Conditions: Own free API key, non-commercial use, stay under the free-tier cap, no redistribution. Checked 2026-12-06 (www.alphavantage.co/terms_of_service/). | Credit www.alphavantage.co and link to the original upstream API/dataset. |
| www.bankofcanada.ca | yes, with limits | Bank of Canada Terms of Use — permission to freely use, copy, distribute and transmit website content with attribution (https://www.bankofcanada.ca/terms/) | Bank of Canada Valet API; link to https://www.bankofcanada.ca/valet/ and the Terms of Use at https://www.bankofcanada.ca/terms/. |
| www.bankofengland.co.uk | yes, with limits | Open Government Licence for Database data; some exchange-rate data excluded; personal and internal non-commercial use of site content. Conditions: Attribute under OGL; avoid excessive request rates; check that the yield-curve series is not on the excluded third-party list. Checked 2026-12-06 … | OGL attribution; SONIA needs a specific statement |
| www.bgs.ac.uk | yes | BGS mineral statistics terms; attribution required; redistribution restricted | British Geological Survey (BGS) World Mineral Production; credit BGS and link to https://www.bgs.ac.uk/mineralsuk/statistics/world-mineral-statistics/. |
| www.carbonbrief.org | yes, with limits | Creative Commons (version not named); non-commercial, unadapted reproduction with credit. Conditions: Headline and link with credit; no adaptation; no commercial use. Checked 2026-12-06 (www.carbonbrief.org/about). | Credit Carbon Brief and link to the article |
| www.cbp.gov | yes | US government public-domain work unless otherwise noted. Copyright notice reviewed 2026-10-19 for the Nationwide Encounters CSV. | Credit US Customs and Border Protection and link to the Nationwide Encounters source. Encounters are enforcement events, not unique people. |
| www.cbr.ru | yes, with limits | User agreement: materials usable with rightsholder consent, quotes must link back. Limits: No abnormal load on the website. Conditions: Link to the source; avoid load that disrupts the site. English About page says materials may be reproduced without volume limit. Checked 2026-12-06 (cbr.ru/eng/user_agreement/). | Link back to the website |
| www.cftc.gov | yes | U.S. government public data; CFTC terms apply | U.S. Commodity Futures Trading Commission (CFTC); link to the original notice/feed. |
| www.climatecentral.org | yes, with limits | Climate Matters graphics CC BY 4.0; terms allow non-commercial, educational and news use. Conditions: Credit Climate Central; non-commercial; keep logo on its graphics. Checked 2026-12-06 (climatecentral.org/what-we-do/legal). | Credit Climate Central |
| www.comcom.govt.nz | yes | Creative Commons Attribution 4.0 International (https://www.comcom.govt.nz/using-our-website/copyright/) | Fuel price monitoring data, Commerce Commission New Zealand, licensed under CC BY 4.0. https://www.comcom.govt.nz/regulated-industries/fuel/quarterly-monitoring-reports/ |
| www.contractsfinder.service.gov.uk | yes | Open Government Licence v3.0. Conditions: OGL attribution. Checked 2026-12-06 (www.contractsfinder.service.gov.uk/Home/TermsAndConditions). | Contains public sector information licensed under the Open Government Licence v3.0 |
| www.ecb.europa.eu | yes | ECB copyright with free reuse under conditions. Conditions: Cite ECB, mark modifications, tell paying customers it is free from ECB. Checked 2026-12-06 (www.ecb.europa.eu/services/disclaimer/html/index.en.html). | Cite the ECB as source; state any modifications |
| www.ecdc.europa.eu | yes, with limits | CC BY 4.0. Conditions: Attribution and change notice; logo needs permission. Checked 2026-12-06 (www.ecdc.europa.eu/en/copyright). | Acknowledge ECDC, link to CC BY 4.0, indicate changes; database data: Dataset provided by ECDC based on data provided by public health authorities |
| www.eia.gov | yes | Public domain (US Gov). Conditions: Acknowledge EIA as source; logo and some photos have separate restrictions. Checked 2026-12-06 (www.eia.gov/about/copyrights_reuse.php). | Source: U.S. Energy Information Administration (month year) |
| www.fao.org | yes, with limits | CC BY 4.0 for statistical databases (since 1 July 2024, unless dataset says otherwise); web content for non-commercial use with credit. Conditions: Credit FAO, no implied endorsement, check the food price index metadata for exceptions. Checked 2026-12-06 (www.fao.org/contact-us/terms/db-terms-of-use). | Cite FAO with year, database name, access date, URL and Licence: CC-BY-4.0 |
| www.federalregister.gov | yes | U.S. government works are public domain unless otherwise noted. | Credit the U.S. Office of the Federal Register and link to the original FederalRegister.gov document. |
| www.federalreserve.gov | yes, with limits | Public domain unless otherwise indicated. Conditions: Third-party material needs its owner's permission; do not use Board seals. Checked 2026-12-06 (www.federalreserve.gov/disclaimer.htm). | Cite the Board as source (requested) |
| www.gov.uk | yes | Open Government Licence v3.0 (Crown copyright), except where stated. Conditions: OGL attribution; do not overload servers. Applies to the UK Sanctions List XML on sanctionslist.fcdo.gov.uk (same GOV.UK publication page). Checked 2026-12-06 (www.gov.uk/help/terms-conditions); from search summaries of the official page. | Contains public sector information licensed under the Open Government Licence v3.0 |
| www.imf.org | yes, with limits | IMF Special Terms for Statistical Data (custom). Limits: General prohibitions: bulk download by automated technology without explicit permission; no LLM training. Conditions: Non-commercial reuse allowed with credit and note of material transformations; bulk automated download needs permission. The DataMapper API call … | Source: International Monetary Fund, Database Name, link to the dataset |
| www.international.gc.ca | yes, with limits | Government of Canada terms: non-commercial reproduction free; commercial needs permission. Conditions: Non-commercial use, accuracy, source credit. The SEMA list has no legal force. Checked 2026-12-06 (www.canada.ca/en/transparency/terms.html). | Global Affairs Canada, Consolidated Canadian Autonomous Sanctions List; link to https://www.international.gc.ca/world-monde/international_relations-relations_internationales/sanctions/consolidated-consolide.aspx?lang=eng |
| www.matteoiacoviello.com | yes | Free use with credit (no formal licence). Conditions: Credit authors, paper and website. Checked 2026-12-06 (www.matteoiacoviello.com/gpr.htm); from search summaries of the official page. | Caldara, Dario and Matteo Iacoviello (2022), Measuring Geopolitical Risk, American Economic Review, 112(4), 1194-1225 |
| www.migracion.gob.pa | yes, with limits | Used with permission; repository owner confirmed reuse permission on 2026-10-20. | Servicio Nacional de Migración, Panamá. https://www.migracion.gob.pa/estadisticas/. Figures are preliminary and subject to revision. |
| www.mof.go.jp | yes | Public Data License 1.0 (PDL1.0, compatible with CC BY 4.0) unless a page states otherwise. Conditions: cite the source, state any processing. Checked 2026-12-09 (www.mof.go.jp/about_mof/notice/). | Cite 財務省 (Ministry of Finance Japan) and link the notice; the title shown is the ministry's own. |
| www.newyorkfed.org | yes | Non-exclusive licence to use, copy and distribute content for personal or business purposes. Limits: Automated access allowed if it does not interfere with the site; no rate stated. Conditions: Keep notices, label modifications, no endorsement, reference-rate data needs its disclaimer. Checked 2026-12-06 … | (c) year Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org. |
| www.opensanctions.org | yes, with limits | CC BY-NC 4.0 (non-commercial); commercial use needs a Screening/Reseller licence. Conditions: Personal, non-commercial use only; do not use for commercial screening or redistribute in products; attribute OpenSanctions; underlying sources may carry their own terms. Checked 2026-12-09 (www.opensanctions.org/licensing/). | Credit OpenSanctions and link to the dataset page that the evidence names; use only for non-commercial personal use. |
| www.oref.org.il | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit www.oref.org.il and link to the original upstream API/dataset. |
| www.pizzint.watch | yes, with limits | No terms published: none found when checked on 2026-12-06. Used for personal, non-commercial display only; no redistribution. | Credit www.pizzint.watch and link to the original upstream API/dataset. |
| www.rba.gov.au | yes | CC BY 4.0 for most material; Financial Data and Cash Rate have separate terms. Conditions: Credit RBA, no endorsement, not for use as a financial benchmark; charge-free notice if sold. Checked 2026-12-06 (www.rba.gov.au/copyright/). | Source: Reserve Bank of Australia (year) |
| www.sciencebase.gov | yes | U.S. government public-domain mineral statistics (USGS MCS data release) | U.S. Geological Survey Mineral Commodity Summaries; link to the ScienceBase data release (https://doi.org/10.5066/P1WKQ63T). |
| www.sec.gov | yes | U.S. government public data; SEC terms apply | U.S. Securities and Exchange Commission (SEC). |
| www.smartraveller.gov.au | yes | Creative Commons Attribution (version not read on the page itself). Conditions: Attribution; logo, coat of arms and some images excluded. Checked 2026-12-06 (www.smartraveller.gov.au/copyright); from search summaries of the official page. | Credit the Department of Foreign Affairs and Trade Smartraveller website |
| www.naturalearthdata.com | yes | Natural Earth is public domain; no permission or credit is required (https://www.naturalearthdata.com/about/terms-of-use/, checked 2026-12-24). Used: the 10m admin-1 outlines of South Korea, simplified into public/data/korea-provinces.geojson by scripts/build-korea-provinces.mjs (one-off build, not fetched at run time). | Not required |
| www.stats.gov.cn | yes | Copyright NBS; statistical data may be downloaded and used per law. Limits: No scanning or interfering with the system. Conditions: Credit prominently, no distortion, no harm to the site. Checked 2026-12-06 (www.stats.gov.cn/english/nbs/200701/t20070104_59236.html). | Reprinted from the website of the National Bureau of Statistics and www.stats.gov.cn |
| www.tenders.gov.au | yes | CC BY 3.0 AU (data.gov.au listings). Limits: API token reportedly needed; limits unknown. Conditions: Attribution; API token if required. Checked 2026-12-06 (data.gov.au/data/dataset/austender-contract-notice-export); from search summaries of the official page. | Australian Government AusTender; link to the original notice/feed. |
| www.treasurydirect.gov | yes | Open data, free without restriction (FiscalData); web API terms apply. Limits: Unspecified; access may be blocked for exceeding or circumventing limits. Conditions: No implied endorsement; moderate request rate. Checked 2026-12-06 (treasurydirect.gov/legal-information/developers/web-api-terms/). | May name Fiscal Service as source; no endorsement implied |
| www.weather.gov.hk | yes, with limits | data.gov.hk Terms of Use: free commercial and non-commercial use. Conditions: Attribution; indemnity clause; data may be withdrawn. HKO website content has stricter non-commercial conditions, so prefer the open data feeds. Checked 2026-12-06 (data.gov.hk/en/terms-and-conditions). | Identify source and credit the Government, the data provider and DATA.GOV.HK |
| jumin.mois.go.kr | unconfirmed for reuse | 행정안전부 주민등록 인구통계 CSV (no key). No 공공누리 mark or copyright policy link was found on the statistics pages, which end with "All rights reserved"; the 행정안전부 site's own policy (공공누리 type 1 where marked) is not stated to apply there. No statement permitting or forbidding automated download was found (robots.txt is 404). Checked 2026-12-25. Used for the regional statistics tab: a month is asked for once, one request at a time at least 5 s apart, within the page's own month limits, at most 60 requests a run, and the first refusal stops it. Downloads and figures stay on this machine and are not committed or republished | 행정안전부 주민등록 인구통계 |
| kosis.kr | yes, with limits | KOSIS open API (국가통계포털, key in KOSIS_API_KEY). The FAQ states that with the source (KOSIS and the producing agency) credited, commercial use and redistribution are allowed; international and North Korean statistics are non-commercial (none are used). Limits: 200 requests a minute and 40,000 cells a request; a key is per member and lasts 2 years. Checked 2026-12-25 (kosis.kr/openapi FAQ and developer guide). Used for the regional statistics tab: 국가데이터처 (DT_1B26001_A01, DT_1B81A23, DT_1ES3A03_A01S, DT_1ES3B01J, DT_1JU1512, DT_1JU1501), 한국부동산원 (DT_KAB_11672_S5, DT_KAB_11672_S1), 국토교통부 (DT_MLTM_2082) and 건강보험심사평가원 (DT_HIRA4T); one request at a time, at least 0.7 s apart, and only when a new period should be out. Rows and figures stay on this machine and are not committed or republished | 국가통계포털(KOSIS)과 작성기관(국가데이터처, 한국부동산원, 국토교통부, 건강보험심사평가원) |
| www.data.go.kr | yes | File data, 이용허락범위 제한 없음: 15097972 (행정안전부 population by 읍면동 and age, newest month), 15070297 (한국도로교통공단 traffic accidents by 시군구, 2025), 3074462 (경찰청 crime by region, 2025). Downloaded without a key through the portal page's own download addresses, which are not a documented API and may change. Checked 2026-12-25 on each file page | 행정안전부, 한국도로교통공단, 경찰청 (공공데이터포털) |
| www.utic.go.kr | yes, with limits | National Police Agency UTIC CCTV open data (key tied to a registered C-class IP range). No licence text found on the guide pages. Limits: crawling the camera list or its attributes is prohibited; clients making 5 or more requests a second to one URL, or causing 3 or more 50x errors in 10 seconds, are blocked by IP and published. Conditions: check the list at least daily; agencies may interrupt their streams; expressway and national road cameras are to be taken from ITS. Used: the camera spreadsheet once a day, and the two player requests for one camera when the owner opens it (under 2 requests a second, no retries). Video plays directly from each city or river office stream host and is not stored. Checked 2026-12-21 (www.utic.go.kr/guide/utisRefCctv.do). KoreaMonitor also reads the incident list (guide/imsOpenData.do, one request) on demand, at most once a minute (in-process gate plus a 65 s cache copy, failures included) while the incident screen is open and not at all otherwise. Approval terms for redistribution were not seen (no licence text on the guide page). | 경찰청 도시교통정보센터(UTIC) |
| www.who.int | yes, with limits | CC BY-NC-SA 3.0 IGO for publications; website extracts for research or private study, not commercial. Conditions: Non-commercial use only; credit WHO; no endorsement. Checked 2026-12-06 (www.who.int/about/policies/publishing/copyright); from search summaries of the official page. | Credit WHO as source |
| www.worldbank.org | yes, with limits | Datasets default CC BY 4.0; site and API terms allow non-commercial use. Limits: Request volume must not be excessive or abusive; use latest API version. Conditions: Non-commercial API use, attribution, no abusive volume. Pink Sheet carries no licence line of its own, so the default dataset terms are assumed. Checked … | The World Bank: Dataset name: Data source (if known) |
| wwwnc.cdc.gov | yes | Public domain for most content. Conditions: Credit CDC, state no endorsement, do not change substance, note it is free on the CDC site. Checked 2026-12-06 (www.cdc.gov/other/agencymaterials.html). | Source: CDC |

## Data sources whose terms are not confirmed

These are in use or were referenced, and no review concluded. Treat them as private-use only.

- `admin.gse.com.ge`
- `ae.usembassy.gov`
- `aerotime.aero`
- `agriculture.ld.admin.ch`
- `airlinegeeks.com`
- `api-nms.aim.faa.gov`
- `api.data.gov.my`
- `api.datos.gob.mx`
- `api.elections.kalshi.com`
- `api.exa.ai`
- `api.firecrawl.dev`
- `api.github.com`
- `api.hyperliquid.xyz`
- `api.iea.org`
- `api.ioda.inetintel.cc.gatech.edu`
- `api.mercadopublico.cl`
- `api.ossinsight.io`
- `api.planespotters.net`
- `api.publisher.jodidata.org`
- `api.reliefweb.int`
- `api.sam.gov`
- `api.search.brave.com`
- `api.spdrgoldshares.com`
- `api.travelpayouts.com`
- `api.tzevaadom.co.il`
- `api.wto.org`
- `apis.data.go.kr`
- `azure.status.microsoft`
- `bd.usembassy.gov`
- `besttime.app`
- `bitbucket.status.atlassian.com`
- `budgetlab.yale.edu`
- `canadabuys.canada.ca`
- `climate.copernicus.eu`
- `co.usembassy.gov`
- `confluence.status.atlassian.com`
- `corridorrisk.io`
- `creg.gov.co`
- `customer-api.wingbits.com`
- `d24qbtp4vooyzi.cloudfront.net`
- `dados.ons.org.br`
- `dart.fss.or.kr`
- `data.1212.mn`
- `data.moa.gov.tw`
- `data.norges-bank.no`
- `data.stat.gov.lv`
- `datalab.wto.org`
- `dataservices.icao.int`
- `datosabiertos.dgcp.gob.do`
- `de.usembassy.gov`
- `discordstatus.com`
- `do.usembassy.gov`
- `doe.gov.ph`
- `ecos.bok.or.kr`
- `ecs-api.wingbits.com`
- `en.sge.com.cn`
- `en.sse.net.cn`
- `en.wikipedia.org`
- `english.customs.gov.cn`
- `epads.gov.pk`
- `epms.ppra.gov.pk`
- `erp.powergrid.gov.bd`
- `evn.com.vn`
- `fc.yahoo.com`
- `fccc.gov.fj`
- `gamma-api.polymarket.com`
- `hacker-news.firebaseio.com`
- `health.aws.amazon.com`
- `home.treasury.gov`
- `hub.arcgis.com`
- `iccc.gov.pg`
- `id.usembassy.gov`
- `in.usembassy.gov`
- `iss.moex.com`
- `it.usembassy.gov`
- `jira-software.status.atlassian.com`
- `kalshi.com`
- `kh.usembassy.gov`
- `king-prawn-app-6bsvl.ondigitalocean.app`
- `lindas.cz-aws.net`
- `linearstatus.com`
- `lustat.statec.lu`
- `madr.gov.dz`
- `main.un.org`
- `mapservices.weather.noaa.gov`
- `mercadocentral.gob.ar`
- `mm.usembassy.gov`
- `msi.nga.mil`
- `mx.usembassy.gov`
- `my.usembassy.gov`
- `myprocurement.treasury.gov.my`
- `nasstatus.faa.gov`
- `news.google.com`
- `nominatim.openstreetmap.org`
- `opendart.fss.or.kr`
- `petrobangla.org.bd`
- `ph.usembassy.gov`
- `pk.usembassy.gov`
- `pl.usembassy.gov`
- `polymarket.com`
- `portal.korem.kz`
- `portwatch.imf.org`
- `precios.maga.gob.gt`
- `production.dataviz.cnn.io`
- `public.govdelivery.com`
- `publicacionexterna.azurewebsites.net`
- `query.sse.com.cn`
- `query1.finance.yahoo.com`
- `railway.instatus.com`
- `raw.githubusercontent.com`
- `schema.org`
- `sedeaplicaciones.minetur.gob.es`
- `serpapi.com`
- `services7.arcgis.com`
- `services9.arcgis.com`
- `sg.usembassy.gov`
- `simaniger.net`
- `slack-status.com`
- `stat.gov.kg`
- `stat.gov.kz`
- `status.circleci.com`
- `status.claude.com`
- `status.cloud.google.com`
- `status.datadoghq.com`
- `status.digitalocean.com`
- `status.gitlab.com`
- `status.npmjs.org`
- `status.openai.com`
- `status.render.com`
- `status.sentry.io`
- `status.stripe.com`
- `status.supabase.com`
- `status.twilio.com`
- `storage.eop.bg`
- `tcb.gov.bd`
- `th.usembassy.gov`
- `transparency.entsog.eu`
- `ua.usembassy.gov`
- `ugandacoffee.go.ug`
- `view.eumetsat.int`
- `viewfromthewing.com`
- `vn.usembassy.gov`
- `web.archive.org`
- `webgate.ec.europa.eu`
- `www.aaii.com`
- `www.anp.tl`
- `www.app.gov.al`
- `www.armeps.am`
- `www.aviationpros.com`
- `www.aviationweek.com`
- `www.barchart.com`
- `www.bi.go.id`
- `www.cac.gov.cn`
- `www.cbsl.gov.lk`
- `www.chinamoney.com.cn`
- `www.cidrap.umn.edu`
- `www.cloudflarestatus.com`
- `www.coes.org.pe`
- `www.da.gov.ph`
- `www.datos.gov.co`
- `www.dockerstatus.com`
- `www.earthquakescanada.nrcan.gc.ca`
- `www.economia-sniim.gob.mx`
- `www.epdk.gov.tr`
- `www.erb.org.zm`
- `www.eskom.co.za`
- `www.fatf-gafi.org`
- `www.financialresearch.gov`
- `www.flightglobal.com`
- `www.gdacs.org`
- `www.geostat.ge`
- `www.gets.govt.nz`
- `www.githubstatus.com`
- `www.google.com`
- `www.gov.br`
- `www.gub.uy`
- `www.handybulk.com`
- `www.iea.org`
- `www.jodidata.org`
- `www.miit.gov.cn`
- `www.mnd.gov.tw`
- `www.mod.go.jp`
- `www.nabc.go.th`
- `www.ncei.noaa.gov`
- `www.netlifystatus.com`
- `www.niggrid.org`
- `www.notion-status.com`
- `www.ocpv-ci.com`
- `www.onagri.nat.tn`
- `www.opec.org`
- `www.pbc.gov.cn`
- `www.pbs.gov.pk`
- `www.qatarenergy.qa`
- `www.replicatestatus.com`
- `www.safe.gov.cn`
- `www.samr.gov.cn`
- `www.sanctionsmap.eu`
- `www.sonabhy.bf`
- `www.spdrgoldshares.com`
- `www.szse.cn`
- `www.theguardian.com`
- `www.unep.org`
- `www.unognewsroom.org`
- `www.vercel-status.com`
- `www.viwanda.go.tz`
- `www.zoomstatus.com`
- `www2.moeaea.gov.tw`

## News feeds

370 publisher feed hosts are read as RSS or Atom. They are used for headlines and links back to the publisher in a private reader. Per-publisher terms were not reviewed one by one (60 have a recorded review); the feed list itself is `shared/news-catalog.json`.
