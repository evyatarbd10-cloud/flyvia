/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#07080a', 900: '#0b0d10', 850: '#0f1216', 800: '#14181d', 700: '#1c2128', 600: '#262c35', 500: '#3a424e', 400: '#6b7480', 300: '#9aa3ae', 200: '#c9cfd6', 100: '#eef1f4' },
        gold: { 300: '#f3dc96', 400: '#e9c766', 500: '#d4af37', 600: '#b08d26', 700: '#7d6419' },
        bull: '#22c55e',
        bear: '#ef4444',
      },
      fontFamily: {
        sans: ['Heebo', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      keyframes: {
        flashUp: { '0%': { color: '#22c55e' }, '100%': { color: 'inherit' } },
        flashDown: { '0%': { color: '#ef4444' }, '100%': { color: 'inherit' } },
        fadeIn: { '0%': { opacity: 0, transform: 'translateY(4px)' }, '100%': { opacity: 1, transform: 'none' } },
      },
      animation: { flashUp: 'flashUp 1s ease-out', flashDown: 'flashDown 1s ease-out', fadeIn: 'fadeIn .25s ease-out' },
    },
  },
  plugins: [],
};
