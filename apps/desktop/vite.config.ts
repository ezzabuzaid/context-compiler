import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// One build for the three parts of the app: the page (client), the main
// process and the preload. The app ships only dist, so main and preload bundle
// every import but electron, which Electron provides.
export default defineConfig({
  root: import.meta.dirname,
  // The page loads its assets relative to cc-host://app/index.html.
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom'] },
  // desktop:start loads the page from this server. The page's errors and
  // warnings reach its terminal, whoever started it.
  server: { port: 5737, strictPort: true, forwardConsole: true },
  build: { outDir: 'dist' },
  environments: {
    client: {
      build: {
        outDir: 'dist/renderer',
        modulePreload: { polyfill: false },
      },
    },
    main: {
      resolve: { noExternal: true },
      build: {
        outDir: 'dist/main',
        ssr: true,
        target: 'node24',
        rolldownOptions: {
          input: 'src/main/main.ts',
          external: ['electron'],
          output: { format: 'esm', entryFileNames: 'main.mjs' },
        },
      },
    },
    preload: {
      resolve: { noExternal: true },
      build: {
        outDir: 'dist/preload',
        ssr: true,
        target: 'node24',
        rolldownOptions: {
          input: 'src/preload/preload.ts',
          external: ['electron'],
          output: { format: 'cjs', entryFileNames: 'preload.cjs' },
        },
      },
    },
  },
  // Turns on Vite's app build, which builds every environment.
  builder: {},
});
