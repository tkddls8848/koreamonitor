import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FakeWebMcpModelContext,
  createFakeWebMcpRuntime,
} from './helpers/fake-webmcp-model-context.mjs';

const settlePromises = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function createBindings(overrides = {}) {
  return {
    openCountryBriefByCode: async () => true,
    resolveCountryName: (code) => `Country ${code}`,
    openSearch: async () => true,
    getDashboardContext: async () => ({
      variant: 'full',
      map: {
        view: 'global',
        center: { lat: 0, lon: 0 },
        zoom: 2,
        timeRange: '7d',
        enabledLayers: [],
      },
      panels: { mounted: ['map'], enabled: ['map'] },
    }),
    listMapLayerCatalog: async () => ({
      variant: 'full',
      rendererKind: 'deck',
      enabledLayers: [],
      liveLayerKeys: ['conflicts', 'weather', 'hotspots'],
      hasPremium: false,
      deckGlActive: true,
    }),
    listDashboardPanels: async () => ({
      variant: 'full',
      total: 1,
      hasMore: false,
      nextCursor: null,
      panels: [{
        id: 'map',
        label: 'Map',
        category: 'core',
        variants: ['full'],
        enabled: true,
        mounted: true,
        entitled: true,
        available: true,
      }],
    }),
    switchMonitor: async (monitor) => ({
      ok: true,
      status: 'applied',
      destination: monitor,
      navigation: 'none',
      message: 'Already on that monitor.',
      context: {
        variant: monitor,
        map: {
          view: 'global',
          center: { lat: 0, lon: 0 },
          zoom: 2,
          timeRange: '7d',
          enabledLayers: [],
        },
        panels: { mounted: ['map'], enabled: ['map'] },
      },
    }),
    openSettings: async () => ({
      ok: true,
      status: 'applied',
      destination: 'settings',
      overlay: 'open',
      tab: 'settings',
      message: 'Opened settings.',
      context: {
        variant: 'full',
        map: {
          view: 'global',
          center: { lat: 0, lon: 0 },
          zoom: 2,
          timeRange: '7d',
          enabledLayers: [],
        },
        panels: { mounted: ['map'], enabled: ['map'] },
      },
    }),
    openAlerts: async () => ({
      ok: true,
      status: 'applied',
      destination: 'alerts',
      overlay: 'open',
      tab: 'notifications',
      message: 'Opened alerts.',
      context: {
        variant: 'full',
        map: {
          view: 'global',
          center: { lat: 0, lon: 0 },
          zoom: 2,
          timeRange: '7d',
          enabledLayers: [],
        },
        panels: { mounted: ['map'], enabled: ['map'] },
      },
    }),
    applyDashboardAction: async (action) => ({
      ok: true,
      status: 'applied',
      actionType: action.type,
      message: 'Applied dashboard action.',
      targets: [],
    }),
    searchDashboard: async (query) => ({
      queryLength: query.length,
      results: [],
      resultCount: 0,
      truncated: false,
    }),
    openSearchResult: async () => ({ ok: true, status: 'opened' }),
    setPanelEnabled: async () => ({
      ok: true,
      status: 'applied',
      panelId: 'giving',
      requestedEnabled: true,
      effectiveEnabled: true,
      changed: true,
      message: 'Panel enabled.',
    }),
    listMissionPresets: async () => ({
      ok: true,
      variant: 'full',
      activePresetId: null,
      presets: [],
      count: 0,
    }),
    applyMissionPreset: async () => ({
      ok: true,
      status: 'applied',
      presetId: 'supply-chain-risk',
      label: 'Supply-Chain Risk',
      changed: true,
      monitor: 'full',
      map: {
        view: 'global',
        zoom: 2.3,
        timeRange: '7d',
        enabledLayers: [],
      },
      panels: { enabled: [] },
      message: 'Applied.',
    }),
    openMissionPicker: async () => ({
      ok: true,
      status: 'applied',
      destination: 'mission_picker',
      overlay: 'open',
      message: 'Opened mission presets.',
      context: {
        variant: 'full',
        map: {
          view: 'global',
          center: { lat: 0, lon: 0 },
          zoom: 2,
          timeRange: '7d',
          enabledLayers: [],
        },
        panels: { mounted: ['map'], enabled: ['map'] },
      },
    }),
    listFollowedCountries: async () => ({
      ok: true,
      enabled: true,
      countries: ['DE'],
      count: 1,
      access: 'free',
      limit: 3,
    }),
    setCountryFollowed: async (iso2, followed) => ({
      ok: true,
      status: 'accepted',
      iso2,
      followed,
      message: 'Followed-country state accepted.',
    }),
    applyDashboardTabAction: async (action) => (
      action.type === 'list'
        ? {
            activeTabId: 'tab-main01-abc123',
            tabs: [{ id: 'tab-main01-abc123', name: 'Main', active: true, canDelete: false }],
            tabCount: 1,
            tabsTruncated: false,
            canCreate: true,
            cap: null,
          }
        : {
            ok: true,
            status: 'applied',
            actionType: action.type,
            message: 'Applied dashboard tab action.',
            tabId: typeof action.tabId === 'string' ? action.tabId : 'tab-main01-abc123',
            name: typeof action.name === 'string' ? action.name : 'Main',
            activeTabId: typeof action.tabId === 'string' ? action.tabId : 'tab-main01-abc123',
          }
    ),

    getPanelLayout: async () => ({
      regions: {
        sidebar: { available: true, panelCount: 1 },
        bottom: { available: false, panelCount: 0 },
      },
      panels: [{
        id: 'giving',
        region: 'sidebar',
        index: 0,
        collapsed: false,
        fullscreen: false,
        collapsible: false,
        fullscreenCapable: false,
        fixed: false,
      }],
      panelCount: 1,
    }),
    setPanelCollapsed: async () => ({
      ok: true,
      status: 'applied',
      actionType: 'set_collapsed',
      panelId: 'live-news',
      requestedCollapsed: true,
      effectiveCollapsed: true,
      changed: true,
      message: 'Panel collapsed.',
      persisted: true,
    }),
    movePanel: async () => ({
      ok: true,
      status: 'applied',
      actionType: 'move',
      panelId: 'giving',
      region: 'sidebar',
      index: 0,
      changed: true,
      message: 'Moved panel.',
      persisted: true,
    }),
    setPanelFullscreen: async () => ({
      ok: true,
      status: 'applied',
      actionType: 'set_fullscreen',
      panelId: 'live-news',
      requestedFullscreen: true,
      effectiveFullscreen: true,
      changed: true,
      message: 'Panel entered fullscreen.',
    }),
    getAccessContext: async () => ({
      accountState: 'signed_out',
      clerk: 'unavailable',
      productTier: 'anonymous',
      capabilities: {
        premiumAccess: false,
        apiAccess: false,
        mcpAccess: false,
        dataExport: false,
      },
      limits: {
        enabledPanels: { used: 1, cap: 40 },
        dashboardTabs: { used: 1, cap: 3, canCreate: true },
      },
    }),
    openSignIn: async () => ({ ok: false, status: 'denied', reason: 'clerk_unavailable' }),
    ...overrides,
  };
}

function trackedRuntime(provider) {
  const events = [];
  const harness = createFakeWebMcpRuntime(
    provider,
    (event, data) => events.push({ event, data }),
  );
  return { ...harness, events };
}

async function executeRegistered(provider, name, inputJson = '{}', options = {}) {
  const descriptor = (await provider.getTools()).find((tool) => tool.name === name);
  assert.ok(descriptor, `missing registered WebMCP tool ${name}`);
  return provider.executeTool(descriptor, inputJson, options);
}

describe('WebMCP registry behavioral contract', () => {

  it('rejects the caller before the default target cancellation hop is delivered', async () => {
    const callbackEntered = deferred();
    const targetAbortObserved = deferred();
    let targetSignal;
    const provider = new FakeWebMcpModelContext({ supportsTargetExecutionSignal: true });
    await provider.registerTool({
      name: 'ordering_probe',
      description: 'Test callback cancellation transport ordering.',
      inputSchema: { type: 'object', additionalProperties: false },
      execute: async (_args, execution) => {
        targetSignal = execution.signal;
        targetSignal.addEventListener('abort', () => targetAbortObserved.resolve(), { once: true });
        callbackEntered.resolve();
        await targetAbortObserved.promise;
        targetSignal.throwIfAborted();
      },
    });
    const descriptor = (await provider.getTools())[0];
    const controller = new AbortController();
    const invocation = provider.executeTool(descriptor, '{}', { signal: controller.signal });
    await callbackEntered.promise;

    controller.abort();
    await assert.rejects(invocation, (error) => error.name === 'AbortError');
    assert.equal(targetSignal.aborted, false);

    await targetAbortObserved.promise;
    assert.equal(targetSignal.aborted, true);
  });
});
