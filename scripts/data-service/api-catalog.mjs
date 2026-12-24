#!/usr/bin/env node
// Writes docs/api-catalog.md from buildCatalog(). `--check` exits 1 when the committed file differs.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildCatalog } from './catalog.mjs';

const DOCUMENT = fileURLToPath(new URL('../../docs/api-catalog.md', import.meta.url));
const HAND_WRITTEN = fileURLToPath(new URL('./korea-unconnected.md', import.meta.url));
const UNKNOWN = '확인 안 됨';
const DECISIONS = {
  yes: '허용', 'yes, with limits': '제한부 허용', 'Used, licence not confirmed': '사용 중, 조건 미확인',
  'Not used yet': '아직 미사용',
};

// Subject, then the first segment of the store key.
const GROUPS = [
  ['지진·기상·재난', 'seismology climate wildfire natural weather thermal radiation'],
  ['교통·CCTV', 'road'],
  ['분쟁·안보', 'conflict unrest military intelligence sanctions usni-fleet theater_posture theater-posture displacement risk gdelt temporal policy'],
  ['경제·금융', 'economic markets market trade comtrade bls prediction shared kr china scorecard regulatory demographics resilience'],
  ['에너지', 'energy'],
  ['보건', 'health'],
  ['항공·해운·공급망', 'aviation maritime supply_chain supply-chain portwatch'],
  ['뉴스·연구', 'news live-video research digest relay'],
  ['사이버·인터넷 인프라', 'cyber cf infra'],
  ['종합·예측·기타', ''],
];

const isKorean = host => /\.kr(?::\d+)?(?:\/|$)/.test(host);
const code = value => '`' + value + '`';
const cell = values => (values.length ? values.join('<br>') : UNKNOWN);
const unique = values => [...new Set(values)];

function groupOf({ key }) {
  const parts = key.split(':');
  const domain = parts[0] === 'seed-meta' ? parts[1] : parts[0];
  return (GROUPS.find(([, domains]) => domains.split(' ').includes(domain)) ?? GROUPS.at(-1))[0];
}

const every = minutes => (minutes === null ? '매 수집 회차'
  : minutes >= 1440 && minutes % 1440 === 0 ? `${minutes / 1440}일`
    : minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60}시간` : `${minutes}분`);

export function renderDocument(catalog = buildCatalog()) {
  const licences = new Map([
    ...catalog.unconfirmedHosts.map(host => [host, '조건 미확인']),
    ...[...catalog.decidedHosts, ...catalog.providers].map(({ host, decision }) => [host, DECISIONS[decision] ?? decision]),
  ]);
  const host = name => {
    const bare = name.split('/')[0].replace(/:\d+$/, '');
    return `${name} (${licences.get(bare) ?? licences.get(bare.replace(/^www\./, '')) ?? '문서에 없음'})`;
  };
  const hostsOf = writer => {
    if (writer.hostsShared) return [`${UNKNOWN} (공용 표의 후보: ${writer.hosts.map(host).join(', ')})`];
    return writer.hosts.map(host);
  };
  const keysOf = (hosts, keyNames) => (keyNames.length ? keyNames.map(code).join('<br>') : hosts.length ? '키 없음' : UNKNOWN);

  const datasetRow = dataset => {
    const { writers } = dataset;
    const source = catalog.onDemandSources.find(entry => entry.id === dataset.onDemandSource);
    if (source) {
      return `| ${code(dataset.name)}<br>${code(dataset.key)} | ${cell(dataset.apiPaths.map(code))} | 수집기 없음 (요청 시 조회, 캐시 ${source.cacheSeconds}초) | ${cell(source.endpoints.map(host))} | ${code(source.keyName)} |`;
    }
    const hosts = unique(writers.flatMap(hostsOf));
    const collectors = unique(writers.map(writer => `${code(writer.collector + (writer.section ? '/' + writer.section : ''))} ${every(writer.intervalMinutes)}`));
    return `| ${code(dataset.name)}<br>${code(dataset.key)} | ${cell(dataset.apiPaths.map(code))} | ${cell(collectors)} | ${cell(hosts)} | ${keysOf(hosts, unique(writers.flatMap(writer => writer.keyNames)))} |`;
  };
  const datasetTable = rows => ['| 데이터 / 저장 키 | 로컬 API 경로 | 수집기와 간격 | 제공처 호스트 (이용 조건) | 키 이름 |',
    '|---|---|---|---|---|', ...[...rows].sort((a, b) => a.name.localeCompare(b.name, 'en')).map(datasetRow)];

  const korean = catalog.datasets.filter(dataset => /^(korea|kr|road):/.test(dataset.key)
    || dataset.writers.some(writer => writer.hosts.some(isKorean)));
  const others = catalog.datasets.filter(dataset => !korean.includes(dataset));
  const linkedPaths = new Set(catalog.datasets.flatMap(dataset => dataset.apiPaths));
  const rpcPaths = new Set(catalog.rpc.map(route => route.path));
  const koreanRpc = catalog.rpc.filter(route => route.hosts.some(isKorean) || /\/(list-korea-incidents|list-(nearby-)?road-cameras|get-road-camera-stream|get-place-weather)$/.test(route.path));
  const unlinked = [
    ...catalog.rpc.filter(route => !linkedPaths.has(route.path) && !koreanRpc.includes(route)),
    ...catalog.routeTemplates.filter(path => !linkedPaths.has(path) && !rpcPaths.has(path))
      .map(path => ({ method: UNKNOWN, path, hosts: [], keyNames: [], template: true })),
  ];
  const routeRow = route => `| ${code(route.path)} | ${route.method} | ${cell(route.hosts.map(host))} | ${route.template ? UNKNOWN : route.keyNames.length ? route.keyNames.map(code).join('<br>') : route.hosts.length ? '키 없음' : UNKNOWN} |`;
  const routeTable = rows => ['| 로컬 API 경로 | 메서드 | 제공처 호스트 (이용 조건) | 키 이름 |', '|---|---|---|---|', ...rows.map(routeRow)];
  const jobs = catalog.collectors.flatMap(collector => collector.jobs.map(job => ({ collector: collector.name, ...job })));
  const written = new Set(catalog.datasets.flatMap(dataset => dataset.writers.map(writer => `${writer.collector}/${writer.section}`)));
  const orphanJobs = jobs.filter(job => !written.has(`${job.collector}/${job.section}`));

  const lines = [
    '# API·데이터 목록',
    '',
    '<!-- 생성 파일. 손으로 고치지 말고 `npm run generate`를 실행한다. 원본: scripts/data-service/ -->',
    '',
    '이 저장소의 서버 API, 수집기, 저장 데이터를 다른 프로젝트에서 다시 쓰기 위한 목록이다. 코드에서 만든다.',
    '실행과 백업은 [독립 데이터 서비스](../scripts/data-service/README.md), 키 설정은 [개인 서버 안내](SELF_HOSTING.md), 이용 조건의 근거는 [source-terms.md](source-terms.md)를 본다. 같은 내용을 JSON으로 받으려면 `npm run --silent catalog:data-service`를 실행한다.',
    '',
    `API 경로 ${catalog.rpc.length}개(RPC)와 라우트 파일 ${catalog.routeTemplates.length}개, 수집기 ${catalog.collectors.length}개(실행 단위 ${jobs.length}개), 데이터셋 ${catalog.datasets.length}개, 조건을 검토한 제공처 ${catalog.providers.length}곳.`,
    '',
    '## 읽는 법',
    '',
    '- 경로는 로컬 서버(기본 `http://localhost:3000`) 기준이다. `/api/bootstrap?keys=<이름>`은 저장된 값을 그대로 준다.',
    '- 연결(수집기, 경로, 호스트, 키)은 코드를 실행하지 않고 읽은 것이다. 코드에서 알 수 없으면 "확인 안 됨"이다. "확인 안 됨"은 없다는 뜻이 아니다.',
    '- 호스트와 키 이름은 수집 스크립트 단위다. 그 스크립트가 참조하는 코드에 적힌 것이어서 대체 원천, 선택 키, 출처 표시용 링크가 섞일 수 있다.',
    '- "키 없음"은 그 코드에서 키 이름을 찾지 못했다는 뜻이다. 키 값은 어디에도 적지 않는다.',
    '- 간격은 수집기가 성공한 값을 다시 받지 않는 시간이다. 실제 수집 여부와 최신성은 `GET /api/health`로 확인한다.',
    '- 이용 조건은 개인·비상업 사용을 전제로 검토한 결과다. 공개나 재배포 전에는 다시 검토한다.',
    '',
    '## 한국 원천',
    '',
    '### 화면이 요청할 때 조회 (수집기 없음)',
    '',
    '| 원천 | 로컬 API 경로 | 제공처 엔드포인트 (이용 조건) | 키 이름 | 캐시 |',
    '|---|---|---|---|---|',
    ...catalog.onDemandSources.map(source => `| ${source.label}${source.connected ? '' : ' (연결 안 됨: 파서 없음)'} | ${code(source.path)} | ${cell(source.endpoints.map(host))} | ${code(source.keyName)} | ${source.connected ? `${source.cacheSeconds}초` : UNKNOWN} |`),
    '',
    '### 한국 관련 RPC',
    '',
    ...routeTable(koreanRpc),
    '',
    '### 한국 원천 수집 데이터',
    '',
    ...datasetTable(korean),
    '',
    readFileSync(HAND_WRITTEN, 'utf8').replaceAll('\r\n', '\n').trim(),
    '',
  ];
  for (const [group] of GROUPS) {
    const rows = others.filter(dataset => groupOf(dataset) === group);
    if (!rows.length) continue;
    lines.push(`## ${group}`, '');
    if (group === '뉴스·연구') lines.push('뉴스 수집기가 읽는 피드 목록은 코드가 아니라 `shared/news-catalog.json`에 있다.', '');
    lines.push(...datasetTable(rows), '');
  }
  lines.push(
    '## 데이터셋에 연결되지 않은 API',
    '',
    '저장 키를 코드에서 찾지 못한 경로다. 요청할 때 제공처를 직접 부르거나, 저장 키를 실행 중에 만드는 경로가 섞여 있다. 쓰기 작업을 하는 경로도 있으니 부르기 전에 핸들러를 읽는다.',
    '',
    ...routeTable(unlinked),
    '',
    '## 데이터셋에 연결되지 않은 수집 작업',
    '',
    '| 수집기 | 스크립트 | 간격 | 제공처 호스트 (이용 조건) | 키 이름 |',
    '|---|---|---|---|---|',
    ...orphanJobs.map(job => `| ${code(job.collector + (job.section ? '/' + job.section : ''))} | ${code(job.script)} | ${every(job.intervalMinutes)} | ${cell(hostsOf(job))} | ${keysOf(job.hosts, job.keyNames)} |`),
    '',
  );
  return lines.join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const next = renderDocument();
  let current = '';
  try { current = readFileSync(DOCUMENT, 'utf8').replaceAll('\r\n', '\n'); } catch {}
  if (process.argv.includes('--check')) {
    if (current !== next) {
      console.error('docs/api-catalog.md is stale. Run `npm run generate`.');
      process.exitCode = 1;
    }
  } else writeFileSync(DOCUMENT, next);
}
