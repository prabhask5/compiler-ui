import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    // SvelteKit 3 takes its options here; there is no svelte.config.js.
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter({
        fallback: 'index.html'
      }),
      version: {
        pollInterval: 60000
      }
    })
  ],
  server: {
    fs: {
      allow: ['wasm/pkg']
    }
  },
  build: {
    chunkSizeWarningLimit: 500,
    target: 'es2020'
  }
});
