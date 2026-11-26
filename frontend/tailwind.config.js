/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#060a14',
        navy: '#0b1222',
        surface: '#111b30',
        'surface-elevated': '#172540',
        cyanbrand: '#22d3ee',
        tealbrand: '#14b8a6',
        emeraldbrand: '#10b981',
        amberbrand: '#f59e0b',
        rosebrand: '#f43f5e',
        violetbrand: '#8b5cf6'
      },
      fontFamily: {
        sans: [
          'Inter',
          'Ubuntu',
          'Cantarell',
          'DejaVu Sans',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'sans-serif'
        ],
        mono: [
          'JetBrains Mono',
          'Fira Code',
          'Ubuntu Mono',
          'DejaVu Sans Mono',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Consolas',
          'monospace'
        ]
      },
      boxShadow: {
        glass: '0 18px 42px -12px rgba(2, 6, 23, 0.55)',
        glow: '0 0 28px -4px rgba(34, 211, 238, 0.28)'
      }
    }
  },
  plugins: []
};
