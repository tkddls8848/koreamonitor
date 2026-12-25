import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'path';

// KoreaMonitor is one page: korea.html -> src/korea/main.ts. The data comes from the personal server
// (`npm run start:personal`), which also serves the built page; `npm run dev` proxies /api to it.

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

export default defineConfig(() => {
  const isE2E = process.env.VITE_E2E === '1';
  // DEV_PORT overrides the 5173 default. A non-integer or out-of-range value falls back to 5173, so a typo cannot
  // crash listen() with ERR_SOCKET_BAD_PORT. It is not VITE_-prefixed, so it never reaches the client bundle.
  const parsedDevPort = Number(process.env.DEV_PORT);
  const devPort = Number.isInteger(parsedDevPort) && parsedDevPort >= 1 && parsedDevPort <= 65535 ? parsedDevPort : 5173;

  return {
    // Run Playwright with the explicitly supplied environment, including on machines with
    // personal dev-server credentials in the repository root.
    envDir: isE2E ? false : undefined,
    plugins: [screenRoutePlugin()],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src'),
      },
    },
    build: {
      sourcemap: false,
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
