import 'maplibre-gl/dist/maplibre-gl.css';
import './korea.css';
import './stats.css';
import '../bootstrap/abort-signal-fallbacks';
import '../bootstrap/dom-fallbacks';
import { KoreaApp } from './app.ts';
import { StatsScreen } from './stats.ts';
import { parseStatsHash } from './stats-model.ts';
import { TourScreen } from './tour.ts';
import { parseRoute, type Mode } from './tour-model.ts';

const app = new KoreaApp();
app.start();
const tour = new TourScreen({ onPlace: (id) => history.replaceState(null, '', `#tour=${id}`) });
const stats = new StatsScreen({
  onAddress: (hash, push) => {
    if (push) history.pushState(null, '', hash);
    else history.replaceState(null, '', hash);
  },
  onOpenPlace: (id) => go(id ? `#tour=${id}` : '#tour'),
  onOpenIncident: (id) => {
    go(incidentsAddress());
    app.openIncident(id);
  },
  onOpenProvince: (code) => {
    go(incidentsAddress());
    app.openProvince(code);
  },
});
const root = document.getElementById('app') as HTMLElement;
const tabs = [...document.querySelectorAll<HTMLButtonElement>('.kr-mode')];

/** Shows what the address says. The leaving screen ends its video before the other one starts. */
function route(): void {
  const { mode, placeId } = parseRoute(location.hash);
  root.dataset.mode = mode;
  for (const tab of tabs) {
    if (tab.dataset.mode === mode) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  // The leaving screens go first.
  if (mode !== 'tour') tour.hide();
  if (mode !== 'stats') stats.hide();
  if (mode !== 'incidents') app.setActive(false);
  if (mode === 'tour') tour.show(placeId);
  else if (mode === 'stats') stats.show(parseStatsHash(location.hash));
  else app.setActive(true);
}

function incidentsAddress(): string {
  return `${location.pathname}${location.search}`;
}

function go(address: string): void {
  history.pushState(null, '', address);
  route();
}

for (const tab of tabs) {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode as Mode;
    if (mode === parseRoute(location.hash).mode) return;
    go(mode === 'incidents' ? incidentsAddress() : `#${mode}`);
  });
}
// popstate is the back button; hashchange is an address edited by hand. Running route() twice changes nothing.
window.addEventListener('popstate', route);
window.addEventListener('hashchange', route);
route();
