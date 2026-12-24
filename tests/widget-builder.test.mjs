/**
 * AI Widget Builder — E2E / Static verification tests
 *
 * Covers:
 *   1. Relay security  — SSRF guard, auth gate, isPublicRoute, body limit, CORS
 *   2. Widget store    — constants, span-map keys, `cw-` prefix, history trim
 *   3. Title regex     — hyphens in titles (bug fixed: [^\n\-] → [^\n])
 *   5. Panel guardrails — cw- exclusion in UnifiedSettings, event-handlers
 *   6. SSE event types — html_complete, done, error, tool_call all present
 */

import { describe, it } from 'node:test';

import assert from 'node:assert/strict';

import { readFileSync } from 'node:fs';

import { dirname, resolve } from 'node:path';

import { fileURLToPath } from 'node:url';

import vm from 'node:vm';

import crypto from 'node:crypto';

import Anthropic from '@anthropic-ai/sdk';


const __dirname = dirname(fileURLToPath(import.meta.url));

const root = resolve(__dirname, '..');


function src(relPath) {
  return readFileSync(resolve(root, relPath), 'utf-8');
}


// ---------------------------------------------------------------------------
// 12. PRO widget — store and sanitizer
// ---------------------------------------------------------------------------
describe('PRO widget — store and sanitizer', () => {
  const sandbox = src('public/wm-widget-sandbox.html');

  it('widget sandbox trusts worldmonitor.app hosts and never a vercel.app name pattern', () => {
    assert.ok(
      sandbox.includes("url.hostname === 'worldmonitor.app'")
        && sandbox.includes("url.hostname.endsWith('.worldmonitor.app')"),
      'sandbox must parse hostname and allow the worldmonitor.app apex/subdomains only',
    );
    assert.ok(
      !sandbox.includes("endsWith('worldmonitor.app')") && !sandbox.includes('endsWith("worldmonitor.app")'),
      'sandbox must not use raw suffix checks that allow evilworldmonitor.app',
    );
    // `<project>.vercel.app` goes to whichever Vercel account claims the name
    // first, so a team-slug suffix proves nothing. Previews are trusted only
    // as the deployment that served the sandbox (same origin).
    assert.ok(!/vercel\\?\.app/.test(sandbox), 'sandbox must not match vercel.app hosts by pattern');
    assert.ok(!sandbox.includes('ALLOWED_VERCEL_TEAM_SLUGS'), 'team-slug allowlist must stay retired');
  });

  it('widget sandbox behavior accepts its own Vercel preview and blocks foreign and spoofed parents', () => {
    const script = sandbox.match(/<script>\r?\n([\s\S]*?)\r?\n<\/script>/)?.[1];
    assert.ok(script, 'sandbox inline script not found');

    const ownPreview = 'https://worldmonitor-git-feature-eliewm.vercel.app';
    function runSandbox(referrer, sandboxOrigin = ownPreview) {
      const readyMessages = [];
      const writes = [];
      const listeners = new Map();
      const parent = {
        postMessage(payload, targetOrigin) {
          readyMessages.push({ payload, targetOrigin });
        },
      };
      function FakeEventTarget() {}
      FakeEventTarget.prototype.addEventListener = (type, listener) => {
        listeners.set(type, listener);
      };
      function FakeEvent() {}
      FakeEvent.prototype.stopImmediatePropagation = () => {};
      const sandboxWindow = new FakeEventTarget();
      sandboxWindow.location = { hash: '#id=wm-1&token=test-token', origin: sandboxOrigin };
      sandboxWindow.parent = parent;
      const context = {
        URL,
        URLSearchParams,
        Event: FakeEvent,
        EventTarget: FakeEventTarget,
        document: {
          referrer,
          open() {},
          write(html) {
            writes.push(html);
          },
          close() {},
        },
        window: sandboxWindow,
      };
      vm.runInNewContext(script, context);
      const message = listeners.get('message');
      assert.equal(typeof message, 'function', 'message listener must be registered');
      return { parent, readyMessages, writes, message };
    }

    const allowed = runSandbox('https://worldmonitor-git-feature-eliewm.vercel.app/dashboard');
    assert.equal(allowed.readyMessages.length, 1);
    assert.equal(allowed.readyMessages[0].targetOrigin, 'https://worldmonitor-git-feature-eliewm.vercel.app');
    assert.deepEqual(JSON.parse(JSON.stringify(allowed.readyMessages[0].payload)), {
      type: 'wm-widget-ready',
      id: 'wm-1',
      token: 'test-token',
    });
    allowed.message({
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>ok</p>' },
      origin: 'https://worldmonitor-git-feature-eliewm.vercel.app',
      source: allowed.parent,
    });
    assert.deepEqual(allowed.writes, ['<p>ok</p>']);
    allowed.message({
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>second</p>' },
      origin: 'https://worldmonitor-git-feature-eliewm.vercel.app',
      source: allowed.parent,
    });
    assert.deepEqual(allowed.writes, ['<p>ok</p>'], 'only the first accepted message may write');

    const invalidMessages = [
      {
        data: { type: 'other', id: 'wm-1', token: 'test-token', html: '<p>bad type</p>' },
        origin: 'https://worldmonitor.app',
      },
      {
        data: { type: 'wm-html', id: 'wrong-id', token: 'test-token', html: '<p>bad id</p>' },
        origin: 'https://worldmonitor.app',
      },
      {
        data: { type: 'wm-html', id: 'wm-1', token: 'wrong-token', html: '<p>bad token</p>' },
        origin: 'https://worldmonitor.app',
      },
    ];
    for (const invalidMessage of invalidMessages) {
      const rejected = runSandbox('https://worldmonitor.app/dashboard');
      rejected.message({ ...invalidMessage, source: rejected.parent });
      assert.deepEqual(rejected.writes, []);
    }

    const wrongSource = runSandbox('https://worldmonitor.app/dashboard');
    wrongSource.message({
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>bad source</p>' },
      origin: 'https://worldmonitor.app',
      source: {},
    });
    assert.deepEqual(wrongSource.writes, []);

    // A third party's look-alike preview embedding a different deployment's
    // sandbox (or the production sandbox) must be rejected.
    for (const [referrer, sandboxOrigin] of [
      ['https://worldmonitor-attacker-eliewm.vercel.app/', ownPreview],
      ['https://worldmonitor-attacker-eliewm.vercel.app/', 'https://worldmonitor.app'],
    ]) {
      const foreign = runSandbox(referrer, sandboxOrigin);
      assert.deepEqual(foreign.readyMessages, [], `${referrer} -> ${sandboxOrigin}`);
      foreign.message({
        data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>bad</p>' },
        origin: 'https://worldmonitor-attacker-eliewm.vercel.app',
        source: foreign.parent,
      });
      assert.deepEqual(foreign.writes, [], `${referrer} -> ${sandboxOrigin}`);
    }

    const spoofed = runSandbox('https://worldmonitor-git-feature-eliewm.vercel.app.evil.com/');
    assert.deepEqual(spoofed.readyMessages, []);
    spoofed.message({
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>bad</p>' },
      origin: 'https://worldmonitor-git-feature-eliewm.vercel.app.evil.com',
      source: spoofed.parent,
    });
    assert.deepEqual(spoofed.writes, []);
  });

  it('widget sandbox trusts a localhost referrer only when the sandbox itself is also running on localhost', () => {
    // This file (public/wm-widget-sandbox.html) ships byte-for-byte to
    // production -- there is no build-time dev/prod flag available inside
    // it. Anyone can run their own local HTTP server and set
    // document.referrer to http://localhost freely, so trusting that
    // referrer alone would let such a page embed the PRODUCTION sandbox
    // and receive real widget HTML. The fix requires window.location
    // (the sandbox's own, unspoofable origin) to also be localhost.
    const script = sandbox.match(/<script>\r?\n([\s\S]*?)\r?\n<\/script>/)?.[1];
    assert.ok(script, 'sandbox inline script not found');

    function runSandboxAt(selfHostname, referrer, selfOrigin = `${new URL(referrer).protocol}//${selfHostname}:5173`) {
      const readyMessages = [];
      const writes = [];
      const listeners = new Map();
      const parent = {
        postMessage(payload, targetOrigin) {
          readyMessages.push({ payload, targetOrigin });
        },
      };
      function FakeEventTarget() {}
      FakeEventTarget.prototype.addEventListener = (type, listener) => {
        listeners.set(type, listener);
      };
      function FakeEvent() {}
      FakeEvent.prototype.stopImmediatePropagation = () => {};
      const sandboxWindow = new FakeEventTarget();
      sandboxWindow.location = { hash: '#id=wm-1&token=test-token', hostname: selfHostname, origin: selfOrigin };
      sandboxWindow.parent = parent;
      const context = {
        URL,
        URLSearchParams,
        Event: FakeEvent,
        EventTarget: FakeEventTarget,
        document: {
          referrer,
          open() {},
          write(html) {
            writes.push(html);
          },
          close() {},
        },
        window: sandboxWindow,
      };
      vm.runInNewContext(script, context);
      const message = listeners.get('message');
      assert.equal(typeof message, 'function', 'message listener must be registered');
      return { parent, readyMessages, writes, message };
    }

    // Production sandbox (window.location.hostname === worldmonitor.app)
    // embedded by a page whose referrer claims http://localhost: must be
    // rejected outright, both for the initial readiness ping and for a
    // forged wm-html delivery attempt.
    const prodAgainstLocalhostReferrer = runSandboxAt('worldmonitor.app', 'http://localhost:5173/dashboard');
    assert.deepEqual(
      prodAgainstLocalhostReferrer.readyMessages,
      [],
      'production sandbox must not send the readiness ping to a localhost-claiming referrer',
    );
    prodAgainstLocalhostReferrer.message({
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>should not render</p>' },
      origin: 'http://localhost:5173',
      source: prodAgainstLocalhostReferrer.parent,
    });
    assert.deepEqual(
      prodAgainstLocalhostReferrer.writes,
      [],
      'production sandbox must not accept HTML claiming to come from localhost',
    );

    // Same check for 127.0.0.1.
    const prodAgainst127Referrer = runSandboxAt('worldmonitor.app', 'http://127.0.0.1:5173/dashboard');
    assert.deepEqual(prodAgainst127Referrer.readyMessages, []);

    // Legitimate local dev: both the sandbox page itself and the embedding
    // page run on localhost (e.g. `npm run dev`). This must keep working.
    const devSandbox = runSandboxAt('localhost', 'http://localhost:5173/dashboard');
    const foreignPort = runSandboxAt('localhost', 'http://localhost:4000/attack', 'http://localhost:5173');
    assert.deepEqual(foreignPort.readyMessages, []);
    foreignPort.message({ source: foreignPort.parent, origin: 'http://localhost:4000',
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<script>attack()</script>' } });
    assert.deepEqual(foreignPort.writes, []);
    assert.equal(devSandbox.readyMessages.length, 1, 'dev sandbox on localhost must still trust a localhost parent');
    assert.equal(devSandbox.readyMessages[0].targetOrigin, 'http://localhost:5173');
    devSandbox.message({
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>dev ok</p>' },
      origin: 'http://localhost:5173',
      source: devSandbox.parent,
    });
    assert.deepEqual(devSandbox.writes, ['<p>dev ok</p>']);

    // 127.0.0.1 sandbox self-origin (some dev setups bind there instead).
    const dev127Sandbox = runSandboxAt('127.0.0.1', 'http://127.0.0.1:5173/dashboard');
    assert.equal(dev127Sandbox.readyMessages.length, 1, '127.0.0.1 dev sandbox must trust a 127.0.0.1 parent');

    // HTTPS variants — same hostname gate, protocol-agnostic for localhost.
    const prodHttpsLocalhost = runSandboxAt('worldmonitor.app', 'https://localhost:5173/dashboard');
    assert.deepEqual(prodHttpsLocalhost.readyMessages, [], 'prod must block https localhost too');
    prodHttpsLocalhost.message({
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>should not render</p>' },
      origin: 'https://localhost:5173',
      source: prodHttpsLocalhost.parent,
    });
    assert.deepEqual(prodHttpsLocalhost.writes, []);
    const prodHttps127 = runSandboxAt('worldmonitor.app', 'https://127.0.0.1:5173/dashboard');
    assert.deepEqual(prodHttps127.readyMessages, []);
    const devHttpsLocalhost = runSandboxAt('localhost', 'https://localhost:5173/dashboard');
    assert.equal(devHttpsLocalhost.readyMessages.length, 1, 'dev localhost must trust https localhost parent');
    assert.equal(devHttpsLocalhost.readyMessages[0].targetOrigin, 'https://localhost:5173');
    devHttpsLocalhost.message({
      data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: '<p>dev https ok</p>' },
      origin: 'https://localhost:5173',
      source: devHttpsLocalhost.parent,
    });
    assert.deepEqual(devHttpsLocalhost.writes, ['<p>dev https ok</p>']);
    const devHttps127 = runSandboxAt('127.0.0.1', 'https://127.0.0.1:5173/dashboard');
    assert.equal(devHttps127.readyMessages.length, 1, '127.0.0.1 dev must trust https 127.0.0.1 parent');
  });

  it('widget sandbox blocks beforeunload without breaking normal events before widget execution', () => {
    const script = sandbox.match(/<script>\r?\n([\s\S]*?)\r?\n<\/script>/)?.[1];
    assert.ok(script, 'sandbox inline script not found');

    function FakeEvent(type) {
      this.type = type;
      this.immediatePropagationStopped = false;
    }

    FakeEvent.prototype.stopImmediatePropagation = function () {
      this.immediatePropagationStopped = true;
    };

    function FakeEventTarget() {
      this.listeners = new Map();
    }

    FakeEventTarget.prototype.addEventListener = function (type, listener, options) {
      const entries = this.listeners.get(type) ?? [];
      entries.push({ listener, options });
      this.listeners.set(type, entries);
    };

    FakeEventTarget.prototype.dispatchEvent = function (event) {
      const entries = [...(this.listeners.get(event.type) ?? [])];
      for (const entry of entries) {
        if (typeof entry.listener === 'function') {
          entry.listener.call(this, event);
        } else {
          entry.listener.handleEvent.call(entry.listener, event);
        }
        if (event.immediatePropagationStopped) break;
        if (entry.options?.once) {
          const current = this.listeners.get(event.type) ?? [];
          this.listeners.set(event.type, current.filter((candidate) => candidate !== entry));
        }
      }
      return true;
    };

    const parent = { postMessage() {} };
    const sandboxWindow = new FakeEventTarget();
    sandboxWindow.location = { hash: '#id=wm-1&token=test-token' };
    sandboxWindow.parent = parent;

    let guardedAtWrite = false;
    let vmContext;
    const document = {
      referrer: 'https://worldmonitor.app/dashboard',
      open() {
        // Real document.open() clears Window listeners. The guard must restore
        // its stopper after this reset and before widget HTML begins parsing.
        sandboxWindow.listeners.clear();
      },
      write(html) {
        sandboxWindow.onbeforeunload = () => 'too late';
        sandboxWindow.addEventListener('beforeunload', () => {
          sandboxWindow.beforeUnloadCalls++;
        });
        guardedAtWrite = sandboxWindow.onbeforeunload === null
          && (sandboxWindow.listeners.get('beforeunload')?.length ?? 0) === 1;

        for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/gi)) {
          vm.runInContext(match[1], vmContext);
        }
      },
      close() {},
    };

    vmContext = vm.createContext({
      URL,
      URLSearchParams,
      Event: FakeEvent,
      EventTarget: FakeEventTarget,
      document,
      window: sandboxWindow,
    });
    vm.runInContext(script, vmContext);

    const message = sandboxWindow.listeners.get('message')?.[0]?.listener;
    assert.equal(typeof message, 'function', 'message listener must be registered');

    const widgetHtml = `<script>
window.beforeUnloadCalls = 0;
window.clickCalls = 0;
window.onbeforeunload = function () {
  window.beforeUnloadCalls++;
  return 'blocked';
};
window.addEventListener('beforeunload', function () {
  window.beforeUnloadCalls++;
});
EventTarget.prototype.addEventListener.call(window, 'beforeunload', function () {
  window.beforeUnloadCalls++;
});
window.addEventListener('click', {
  handleEvent: function () {
    window.clickCalls++;
  }
}, { once: true, passive: true });
window.dispatchEvent(new Event('beforeunload'));
window.dispatchEvent(new Event('click'));
window.dispatchEvent(new Event('click'));
</script>`;

    assert.doesNotThrow(() => {
      message.call(sandboxWindow, {
        data: { type: 'wm-html', id: 'wm-1', token: 'test-token', html: widgetHtml },
        origin: 'https://worldmonitor.app',
        source: parent,
      });
    });

    assert.equal(guardedAtWrite, true, 'beforeunload guard must be active when document.write starts');
    assert.equal(sandboxWindow.onbeforeunload, null, 'onbeforeunload assignments must remain inert');
    sandboxWindow.onbeforeunload = () => 'still blocked';
    assert.equal(sandboxWindow.onbeforeunload, null, 'ordinary reassignment must not restore onbeforeunload');
    assert.equal(sandboxWindow.beforeUnloadCalls, 0, 'the native stopper must block later beforeunload handlers');
    assert.equal(sandboxWindow.clickCalls, 1, 'listener objects and normal event options must still work');
  });
});
