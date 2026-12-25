import {
  ValidationError,
  type CountryEventExposure,
  type ExposureComponent,
  type GetEventExposureRequest,
  type GetEventExposureResponse,
  type GetImpactLinksResponse,
  type ServerContext,
} from '../../../../src/generated/server/koreamonitor/world_overview/v1/service_server';
import { IMPACT_KINDS, IMPACT_LINKS_KEY } from '../../../../shared/impact-links';
import { isAssignedCountryCode } from '../../../../shared/country-code-resolve';
import { CHOKEPOINT_EXPOSURE_KEY, CHOKEPOINT_EXPOSURE_SEED_META_KEY } from '../../../_shared/cache-keys';
import { getCachedJson, getCachedJsonBatch } from '../../../_shared/redis';
import { getScenarioTemplate, type ScenarioTemplate } from '../../supply-chain/v1/scenario-templates';

const isCountry = (code: string) => code !== 'EU' && isAssignedCountryCode(code);
const isHs2 = (code: string) => /^\d{1,2}$/.test(code);
const read = (key: string) => getCachedJson(key, true);
const batch = (keys: string[]) => getCachedJsonBatch(keys, true);

type ExposureManifest = { manifestVersion: number; countryIds: string[]; hs2Codes: string[] };
type SectorExposure = {
  iso2: string;
  hs2: string;
  fetchedAt: string;
  coverage: string;
  exposures: { chokepointId: string; exposureScore: number }[];
};

const validScore = (value: number) => Number.isFinite(value) && value >= 0 && value <= 100;
const sortExposure = (a: CountryEventExposure, b: CountryEventExposure) => b.value - a.value || a.country.localeCompare(b.country);

function sectorComponents(raw: unknown, country: string, hs2: string, template: ScenarioTemplate): ExposureComponent[] {
  const row = raw as SectorExposure | null;
  if (row?.iso2 !== country || row.hs2 !== hs2 || !Array.isArray(row.exposures)
    || !['flow_weighted', 'country_route_fallback'].includes(row.coverage)) return [];
  const asOf = Date.parse(row.fetchedAt);
  if (!Number.isFinite(asOf)) return [];
  const components: ExposureComponent[] = [];
  for (const chokepoint of template.affectedChokepointIds) {
    const matches = row.exposures.filter(item => item?.chokepointId === chokepoint);
    if (matches.length !== 1 || !validScore(matches[0]!.exposureScore)) return [];
    components.push({
      id: `${hs2}:${chokepoint}`,
      value: Number((matches[0]!.exposureScore * template.disruptionPct / 100).toFixed(4)),
      asOf,
      basis: row.coverage,
    });
  }
  return components;
}

async function scenarioExposure(template: ScenarioTemplate, readValue: typeof read, readBatch: typeof batch): Promise<GetEventExposureResponse> {
  const result: GetEventExposureResponse = {
    method: 'Maximum seeded route-exposure score across affected HS2 chapters and chokepoints, scaled by the template closure percentage. Flow-weighted scores model Comtrade importer/exporter route overlap. Fallback scores use country route overlap alone. Scores are model points.',
    unit: 'route-exposure points (0–100)',
    sources: [{ name: 'KoreaMonitor chokepoint exposure with UN Comtrade', url: 'https://comtradeplus.un.org/' }],
    countries: [],
    countriesWithEvidence: 0,
    countriesRequested: 0,
  };
  const manifest = await readValue(CHOKEPOINT_EXPOSURE_SEED_META_KEY) as ExposureManifest | null;
  if (manifest?.manifestVersion !== 1 || !Array.isArray(manifest.countryIds) || !Array.isArray(manifest.hs2Codes)) return result;
  const countries = [...new Set(manifest.countryIds.filter(isCountry))];
  const hs2s = [...new Set((template.affectedHs2 ?? manifest.hs2Codes).filter(isHs2))];
  result.countriesRequested = countries.length;
  if (!hs2s.length) return result;

  // Keep the Redis response bounded even for templates spanning every available sector.
  const batchSize = Math.max(1, Math.floor(240 / hs2s.length));
  for (let offset = 0; offset < countries.length; offset += batchSize) {
    const group = countries.slice(offset, offset + batchSize);
    const values = await readBatch(group.flatMap(country => hs2s.map(hs2 => CHOKEPOINT_EXPOSURE_KEY(country, hs2))));
    for (const country of group) {
      const components = hs2s.flatMap(hs2 => sectorComponents(values.get(CHOKEPOINT_EXPOSURE_KEY(country, hs2)), country, hs2, template));
      if (!components.length) continue;
      result.countriesWithEvidence++;
      const value = Math.max(...components.map(part => part.value));
      if (value === 0) continue;
      result.countries.push({
        country, value, components,
        asOf: Math.min(...components.map(part => part.asOf)),
        partial: components.length < hs2s.length * template.affectedChokepointIds.length
          || components.some(part => part.basis === 'country_route_fallback'),
      });
    }
  }
  result.countries.sort(sortExposure);
  return result;
}

async function impactExposure(linkId: string, kind: string, actor: string, readValue: typeof read): Promise<GetEventExposureResponse> {
  const impact = await readValue(IMPACT_LINKS_KEY) as GetImpactLinksResponse | null;
  const countries = new Map<string, CountryEventExposure>();
  for (const link of Array.isArray(impact?.links) ? impact.links : []) {
    const matches = linkId ? link.id === linkId : link.kind === kind && link.actor === actor && !link.undirected;
    if (!matches || !validScore(link.magnitude) || !Number.isSafeInteger(link.lastSeen) || link.actor === link.target) continue;
    const endpoints = link.undirected ? [link.actor, link.target] : [link.target];
    for (const country of endpoints.filter(isCountry)) {
      const row = countries.get(country) ?? { country, value: 0, asOf: 0, components: [], partial: true };
      row.value += link.magnitude;
      row.asOf = Math.max(row.asOf, link.lastSeen);
      row.components.push({ id: link.id, value: link.magnitude, asOf: link.lastSeen, basis: link.undirected ? 'undirected_link' : 'directed_link' });
      countries.set(country, row);
    }
  }
  return {
    method: 'Sum of magnitudes of matched links in the latest impact-link snapshot. Directed matches count the target. An explicitly selected undirected link counts both endpoints. This reflects captured evidence for the event or relationship.',
    unit: 'impact-link points',
    countries: [...countries.values()].sort(sortExposure),
    countriesWithEvidence: countries.size,
    countriesRequested: 0,
    sources: [{ name: 'KoreaMonitor impact links', url: '/api/world-overview/v1/get-impact-links' }],
  };
}

export async function getEventExposure(
  _ctx: ServerContext, req: GetEventExposureRequest, readValue = read, readBatch = batch,
): Promise<GetEventExposureResponse> {
  const [templateId, linkId, kind, actor] = [req.templateId.trim(), req.linkId.trim(), req.kind.trim().toLowerCase(), req.actor.trim().toUpperCase()];
  if (Number(Boolean(templateId)) + Number(Boolean(linkId)) + Number(Boolean(kind || actor)) !== 1) {
    throw new ValidationError([{ field: 'selector', description: 'Supply one template ID, link ID, or kind and actor.' }]);
  }
  if (templateId) {
    const template = getScenarioTemplate(templateId);
    if (!template?.affectedChokepointIds.length) {
      throw new ValidationError([{ field: 'template_id', description: 'Use a scenario template with affected chokepoints.' }]);
    }
    return scenarioExposure(template, readValue, readBatch);
  }
  if (linkId ? !/^[a-z]+:[A-Z]{2,4}:[A-Z]{2,4}$/.test(linkId)
    : !IMPACT_KINDS.some(value => value === kind) || (!isCountry(actor) && !['EU', 'UN', 'NATO'].includes(actor))) {
    throw new ValidationError([{ field: linkId ? 'link_id' : 'kind/actor', description: 'Use an impact link ID or an impact kind and country or bloc actor.' }]);
  }
  return impactExposure(linkId, kind, actor, readValue);
}
