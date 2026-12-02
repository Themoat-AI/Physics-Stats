/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      colors: {
        ink: { 950: "#0a0c10", 900: "#0f1217", 850: "#141820", 800: "#1a1f29", 700: "#252b37", 600: "#343b49", 400: "#8b95a7", 300: "#b4bccb", 100: "#e8ebf0" },
        brand: { 400: "#7cb7ff", 500: "#4ea1ff", 600: "#2f86f0" },
      },
      boxShadow: { glow: "0 0 0 1px rgba(78,161,255,.35), 0 8px 40px -8px rgba(78,161,255,.45)" },
    },
  },
  plugins: [],
};
