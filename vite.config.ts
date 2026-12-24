import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'path';
import { removeSourceMaps, shouldEmitPublicSourceMaps, viteSourcemapSetting } from './shared/source-map-policy';

// KoreaMonitor is one page: korea.html -> src/korea/main.ts. The data comes from the personal server
// (`npm run start:personal`), which also serves the built page; `npm run dev` proxies /api to it.

// Fail-safe for builds whose maps must not be served: after every other plugin has finished, delete any
// source map left anywhere in the output, including copied public/ trees.
function stripPrivateSourceMapsPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'wm-strip-private-source-maps',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        const removed = await removeSourceMaps(outDir);
        if (removed.length > 0) {
          console.warn(`[wm-strip-private-source-maps] removed ${removed.length} source map(s) from ${outDir}`);
        }
      },
    },
  };
}

// The dev server shows the screen at / and /dashboard, as the personal server does.
function screenRoutePlugin(): Plugin {
  return {
    name: 'korea-screen-route',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (path === '/' || path === '/dashboard' || path === '/dashboard/') {
          req.url = `/korea.html${(req.url ?? '').slice(path.length)}`;
        }
        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const isE2E = process.env.VITE_E2E === '1';
  // DEV_PORT overrides the 5173 default. A non-integer or out-of-range value falls back to 5173, so a typo cannot
  // crash listen() with ERR_SOCKET_BAD_PORT. It is not VITE_-prefixed, so it never reaches the client bundle.
  const parsedDevPort = Number(process.env.DEV_PORT);
  const devPort = Number.isInteger(parsedDevPort) && parsedDevPort >= 1 && parsedDevPort <= 65535 ? parsedDevPort : 5173;
  // Production deploys never publish maps; see shared/source-map-policy.ts.
  const emitPublicSourceMaps = shouldEmitPublicSourceMaps(process.env);
  void mode;

  return {
    // Run Playwright with the explicitly supplied environment, including on machines with
    // personal dev-server credentials in the repository root.
    envDir: isE2E ? false : undefined,
    plugins: [
      screenRoutePlugin(),
      ...(emitPublicSourceMaps ? [] : [stripPrivateSourceMapsPlugin()]),
    ],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src'),
      },
    },
    build: {
      // When maps are not published deliberately they are 'hidden' (no
      // sourceMappingURL) and stripPrivateSourceMapsPlugin removes them.
      sourcemap: viteSourcemapSetting(process.env),
      // maplibre-gl is one chunk of about 1 MB; the screen loads it on purpose.
      chunkSizeWarningLimit: 1400,
      reportCompressedSize: false,
      rollupOptions: {
        input: { korea: resolve(__dirname, 'korea.html') },
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('/maplibre-gl/')) return 'maplibre';
              if (id.includes('/hls.js/')) return 'hls';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port: devPort,
      host: '127.0.0.1',
      proxy: {
        // The data API: the personal server, `npm run start:personal`.
        '/api': { target: `http://127.0.0.1:${process.env.WM_PERSONAL_PORT || 3000}`, changeOrigin: true },
      },
    },
  };
});
