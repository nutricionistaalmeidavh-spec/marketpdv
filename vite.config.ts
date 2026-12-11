import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  base: './',
  // Duas entradas: o caixa (index.html) e o app do celular servido pela rede local (movel.html).
  build: { rollupOptions: { input: { caixa: resolve(import.meta.dirname, 'index.html'), movel: resolve(import.meta.dirname, 'movel.html') } } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // Em desenvolvimento a API vem do servidor local (`npm run server`).
    proxy: { '/api': { target: 'http://127.0.0.1:4317', changeOrigin: true } },
  },
});
