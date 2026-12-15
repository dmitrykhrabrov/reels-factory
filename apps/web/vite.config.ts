import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    // @reels/contracts — linked CJS-пакет из workspace; явно пре-бандлим в dev.
    include: ['@reels/contracts'],
  },
  build: {
    commonjsOptions: {
      // Тот же linked CJS-пакет в build: Vite по умолчанию ищет только node_modules.
      include: [/node_modules/, /packages[\\/]contracts[\\/]dist/],
    },
  },
});
