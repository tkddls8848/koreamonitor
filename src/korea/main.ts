import 'maplibre-gl/dist/maplibre-gl.css';
import './korea.css';
import '../bootstrap/abort-signal-fallbacks';
import '../bootstrap/dom-fallbacks';
import { KoreaApp } from './app.ts';
import { TourScreen } from './tour.ts';
import { parseRoute, type Mode } from './tour-model.ts';

const app = new KoreaApp();
app.start();
const tour = new TourScreen({ onPlace: (id) => history.replaceState(null, '', `#tour=${id}`) });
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
  if (mode === 'tour') {
    app.setActive(false);
    tour.show(placeId);
  } else {
    tour.hide();
    app.setActive(true);
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode as Mode;
    if (mode === parseRoute(location.hash).mode) return;
    history.pushState(null, '', mode === 'tour' ? '#tour' : `${location.pathname}${location.search}`);
    route();
  });
}
// popstate is the back button; hashchange is an address edited by hand. Running route() twice changes nothing.
window.addEventListener('popstate', route);
window.addEventListener('hashchange', route);
route();
