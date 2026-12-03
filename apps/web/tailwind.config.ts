import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        grave: {
          bg: '#0a0e0b',
          panel: '#141a15',
          panel2: '#1b231c',
          text: '#e6e6df',
          muted: '#9aa39a',
          moss: '#7ee08a',
          blood: '#e06a6a',
          bone: '#d8d3c3',
          // >= 3:1 against bg, panel and panel2 (WCAG 1.4.11 non-text contrast)
          edge: '#6b756c',
        },
      },
    },
  },
  plugins: [],
};
export default config;
