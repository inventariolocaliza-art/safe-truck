import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';

// mode 'singlefile' (npm run build:demo): sistema inteiro num HTML para enviar ao cliente; sem PWA,
// que não funciona em file://. O script scripts/build-demo.mjs junta tudo depois do build.
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    mode !== 'singlefile' &&
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'logo-eleva-truck.jpg', 'logo-safe-truck.jpg'],
      manifest: {
        name: 'Eleva Truck — ERP & Despesas',
        short_name: 'Eleva Truck',
        description: 'Sistema ERP Multiempresa e Aplicativo de Despesas Eleva Truck',
        theme_color: '#0b4375',
        background_color: '#0b4375',
        display: 'standalone',
        start_url: '/despesas',
        icons: [
          {
            src: 'favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Endereços /api/ (ex.: ativação do webhook do C6) vão ao servidor, não à tela do app.
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build:
    mode === 'singlefile'
      ? { outDir: 'dist-demo', assetsInlineLimit: Number.MAX_SAFE_INTEGER, rollupOptions: { output: { inlineDynamicImports: true } } }
      : undefined,
  server: {
    // Libera o link do túnel de portas do VS Code (Portas > Encaminhar) para compartilhar o dev server.
    allowedHosts: ['.devtunnels.ms'],
  },
}));
