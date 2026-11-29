/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#070b09', 900: '#0b1210', 800: '#101a16', 700: '#16241e', 600: '#1f3329' },
        gold: { 300: '#f1d98a', 400: '#e6c25a', 500: '#d4af37', 600: '#b8932a' },
      },
    },
  },
  plugins: [],
};
