/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--canvas-bg)',
        surface: {
          solid: 'var(--surface-solid)',
          glass: 'var(--surface-glass)',
          glass3d: 'var(--surface-glass-3d)',
          control: 'var(--surface-control)',
          controlHover: 'var(--surface-control-hover)',
        },
        borderToken: {
          hairline: 'var(--border-hairline)',
          strong: 'var(--border-strong)',
        },
        textToken: {
          primary: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          muted: 'var(--text-muted)',
        },
        accent: {
          primary: 'var(--accent-primary)',
          hover: 'var(--accent-hover)',
          tint: 'var(--accent-tint)',
          ai: 'var(--accent-ai)',
        },
        dori: {
          id: '#FF375F',
          recog: '#FF9F0A',
          obs: '#30D158',
          detect: '#64D2FF',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"Segoe UI Variable"',
          '"Inter"',
          'sans-serif',
        ],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        floating: 'var(--specular-top), var(--shadow-floating)',
      },
      borderRadius: {
        glass: '12px',
      },
    },
  },
  plugins: [],
};
