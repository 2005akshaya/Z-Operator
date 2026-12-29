import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({command, mode}) => {
  // Local development uses the real API. Tests and explicit previews retain their own mode.
  const dev = command === 'serve' && mode === 'development' && !process.env.VITEST;
  const apiMode = dev ? loadEnv(mode, import.meta.dirname, 'VITE_API_MODE').VITE_API_MODE : undefined;
  return {
    define: dev && !apiMode ? {'import.meta.env.VITE_API_MODE': JSON.stringify('http')} : {},
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'local-companion-download',
        configureServer(server) {
          // Serve only the allowlisted package. SPA fallback otherwise downloads index.html.
          server.middlewares.use((req, res, next) => {
            if (req.url?.split('?')[0] !== '/z-operator-reader.zip' ||
                (req.method !== 'GET' && req.method !== 'HEAD')) return next();
            fs.readFile(path.resolve(import.meta.dirname, 'dist/z-operator-reader.zip'), (error, zip) => {
              res.setHeader('Cache-Control', 'no-store');
              if (error) {
                res.statusCode = 404;
                res.end('Build the companion first with python companion/build_reader.py');
                return;
              }
              res.setHeader('Content-Type', 'application/zip');
              res.setHeader('Content-Disposition', 'attachment; filename="z-operator-reader.zip"');
              res.end(zip);
            });
          });
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/ },
              { name: 'validation', test: /[\\/]node_modules[\\/]zod[\\/]/ },
              { name: 'contracts', test: /[\\/]shared[\\/](types[\\/]|security[\\/]|api[\\/]client\.ts$)/ },
              { name: 'fixtures', test: /[\\/]shared[\\/]api[\\/](fixtureClient|fixtureData|milestone\dFixtures)\.ts$/ },
            ],
          },
        },
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy: {
        '/api': {
          target: process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000',
          changeOrigin: false,
          ws: true,
        },
      },
    },
    preview: {
      proxy: {
        '/api': {
          target: process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000',
          changeOrigin: false,
          ws: true,
        },
      },
    },
  };
});
