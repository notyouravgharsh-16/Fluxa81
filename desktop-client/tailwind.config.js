/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./src/renderer/**/*.{html,js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        background: '#090a0f',
        card: '#12151f',
        border: '#1e2333',
        cyan: { 400: '#22d3ee', 500: '#06b6d4' },
        magenta: { 500: '#ec4899', 600: '#db2777' }
      }
    }
  },
  plugins: [],
}
