import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';

export default defineConfig({
  plugins: [
    react(),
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
        start_url: '/app/despesas',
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
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    // Libera o link do túnel de portas do VS Code (Portas > Encaminhar) para compartilhar o dev server.
    allowedHosts: ['.devtunnels.ms'],
  },
});
