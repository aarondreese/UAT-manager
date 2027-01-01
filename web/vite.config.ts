import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // The API port is set once, in the .env file at the root of the repository.
  const { PORT = '3000' } = loadEnv(mode, fileURLToPath(new URL('..', import.meta.url)), 'PORT');

  return {
    plugins: [react()],
    server: { proxy: { '/api': { target: `http://127.0.0.1:${PORT}`, changeOrigin: false } } },
  };
});
