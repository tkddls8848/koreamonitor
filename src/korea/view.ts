/**
 * The pieces of the screen that are built from an incident: a list row, and the head and body of the detail. Every
 * string from an agency goes in through el() as a text node; nothing is parsed as markup.
 */
import { el, type Child } from './dom.ts';
import { kindIcon, routeShield } from './icons.ts';
import {
  bodyText,
  elapsedText,
  endText,
  headline,
  isKind,
  placeText,
  severityTag,
  sourceChips,
  sourceLabel,
  startedText,
  type Kind,
} from './model.ts';
import type { KoreaIncident } from './api.ts';

/** `[icon 교통사고]`: shape and word together, never colour alone. */
export function kindBadge(kind: string): HTMLElement {
  const known = isKind(kind);
  return el('span', { class: 'kr-kind', data: { kind } }, known ? kindIcon(kind as Kind, 13) : null, kind);
}

function chips(entry: KoreaIncident): HTMLElement {
  return el('span', { class: 'kr-chips' }, ...sourceChips(entry).map((label) => el('span', { class: 'kr-chip', text: label })));
}

export function renderRow(entry: KoreaIncident, now: number): HTMLLIElement {
  const tag = severityTag(entry);
  const shield = routeShield(entry.roadClass, entry.roadNo);
  const place = placeText(entry);
  return el('li', { class: 'kr-row', attrs: { role: 'option', tabindex: -1, 'aria-selected': 'false' }, data: { id: entry.id } },
    el('div', { class: 'kr-row-1' },
      kindBadge(entry.kind),
      shield,
      el('strong', { class: 'kr-row-title', text: headline(entry) }),
      tag ? el('span', { class: 'kr-tag', data: { level: entry.level || undefined }, text: tag }) : null,
      el('span', { class: 'kr-elapsed', text: elapsedText(entry, now) }),
    ),
    el('p', { class: 'kr-row-body', text: bodyText(entry) }),
    el('div', { class: 'kr-row-3' },
      el('span', { class: 'kr-place', text: place }),
      chips(entry),
    ),
  );
}

/** A name and its value; a wide value takes the rest of the row. `live` marks a value that changes with the clock. */
function field(name: string, wide: boolean, ...value: Child[]): HTMLElement[] {
  return [el('dt', { class: wide ? 'kr-wide-dt' : undefined, text: name }), el('dd', { class: wide ? 'kr-wide' : undefined }, ...value)];
}

function timeField(name: string, className: string, text: string): HTMLElement[] {
  return [el('dt', { text: name }), el('dd', { class: className, text })];
}

/** The detail's head: kind, shield, title and the way out. */
export function renderDetailHead(entry: KoreaIncident): HTMLElement[] {
  const tag = severityTag(entry);
  return [
    kindBadge(entry.kind),
    routeShield(entry.roadClass, entry.roadNo) ?? el('span', { class: 'kr-shield-none', attrs: { 'aria-hidden': 'true' } }),
    el('h2', { class: 'kr-detail-title', text: headline(entry) }),
    tag ? el('span', { class: 'kr-tag', data: { level: entry.level || undefined }, text: tag }) : null,
  ].filter((node): node is HTMLElement => node !== null);
}

const LONG_TEXT = 110;

function agencyText(entry: KoreaIncident): HTMLElement | null {
  const distinct = entry.sources.filter((source) => source.text);
  const sameAsMain = distinct.length === 1 && distinct[0]?.text === entry.text && !entry.summary;
  if (distinct.length === 0 || sameAsMain) return null;
  return el('details', { class: 'kr-original' },
    el('summary', { text: distinct.length > 1 ? '기관별 원문' : '기관 원문' }),
    ...distinct.map((source) => el('div', { class: 'kr-original-item' },
      el('span', { class: 'kr-original-source', text: sourceLabel(source.source) }),
      el('p', { text: source.text }),
    )),
  );
}

/** The text above is cut at three lines so the video stays in view; a long one is given whole below it. */
function fullText(entry: KoreaIncident): HTMLElement | null {
  const text = bodyText(entry);
  if (text.length <= LONG_TEXT) return null;
  return el('details', { class: 'kr-original' }, el('summary', { text: '내용 전체' }), el('div', { class: 'kr-original-item' }, el('p', { text })));
}

/** The detail's text part: the words, when, where and who said so. */
export function renderDetailBody(entry: KoreaIncident, ended: boolean, now: number): HTMLElement[] {
  const end = endText(entry, now);
  const place = placeText(entry);
  const quake = entry.kind === '지진' && entry.magnitude > 0 ? `규모 ${entry.magnitude}${entry.level ? `, ${entry.level}` : ''}` : '';
  const air = entry.kind !== '지진' && entry.level ? entry.level : '';
  return [
    ended ? el('p', { class: 'kr-ended', attrs: { role: 'status' }, text: '이 사건은 최신 목록에서 사라졌습니다. 끝난 것으로 보이며, 닫을 때까지 마지막 내용을 그대로 둡니다.' }) : null,
    el('div', { class: 'kr-text', text: bodyText(entry) }),
    fullText(entry),
    agencyText(entry),
    el('dl', { class: 'kr-meta' },
      ...timeField('발생', 'kr-started', startedText(entry, now)),
      ...(end ? timeField('종료', 'kr-ending', end) : []),
      ...(place ? field(entry.areaNames.length > 0 ? '지역' : '방향', entry.areaNames.length > 0, place) : []),
      ...(entry.roadName && entry.kind !== '지진' ? field('도로', false, entry.roadName) : []),
      ...(quake ? field('규모', false, quake) : []),
      ...(air ? field('단계', false, air) : []),
      ...(entry.unmappedAreas.length > 0 ? field('위치', true, '시도를 알 수 없어 지도에 표시하지 못했습니다') : []),
      ...field('출처', true, chips(entry)),
    ),
    entry.stretch ? el('p', { class: 'kr-note', text: '한 구간의 양쪽 끝에서 올라온 같은 보고 두 건을 하나로 보여 줍니다. 지도의 점은 한쪽 끝입니다.' }) : null,
  ].filter((node): node is HTMLElement => node !== null);
}

/** Brings the time words of a shown detail up to date without rebuilding it (an opened original stays open). */
export function updateDetailTimes(root: ParentNode, entry: KoreaIncident, now: number): void {
  const started = root.querySelector('.kr-started');
  if (started) started.textContent = startedText(entry, now);
  const ending = root.querySelector('.kr-ending');
  if (ending) ending.textContent = endText(entry, now);
}

/** The time word at the right edge of a row. */
export function updateRowTime(row: Element, entry: KoreaIncident, now: number): void {
  const elapsed = row.querySelector('.kr-elapsed');
  const text = elapsedText(entry, now);
  if (elapsed && elapsed.textContent !== text) elapsed.textContent = text;
}
