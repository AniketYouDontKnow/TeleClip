import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/client/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        tg: {
          bg: '#0e1621',
          panel: '#17212b',
          hover: '#202b36',
          active: '#2b5278',
          accent: '#5288c1',
          border: '#242f3d',
          muted: '#7f91a4',
        },
      },
    },
  },
  plugins: [],
} satisfies Config;
