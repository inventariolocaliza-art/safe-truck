import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eff6fc',
          100: '#dcebf8',
          200: '#bed9f2',
          300: '#91bfe8',
          400: '#5d9ddb',
          500: '#2d76c1',
          600: '#0b4375',
          700: '#093862',
          800: '#082f52',
          900: '#062642',
          950: '#04182b',
        },
        accent: {
          50: '#fff6ed',
          100: '#ffebd4',
          200: '#ffd3a8',
          300: '#ffb370',
          400: '#fb8836',
          500: '#e86a1a',
          600: '#d1520f',
          700: '#ad3d0e',
          800: '#8a3113',
          900: '#702a13',
        },
        surface: {
          DEFAULT: 'rgb(var(--surface) / <alpha-value>)',
          subtle: 'rgb(var(--surface-subtle) / <alpha-value>)',
          elevated: 'rgb(var(--surface-elevated) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

export default config;
