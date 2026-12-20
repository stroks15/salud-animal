/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      // Paleta azul de Clínica Veterinaria Salud Animal (logo azul sobre blanco).
      colors: {
        "error-container": "#ffdad6",
        "on-tertiary-container": "#9da6ab",
        "primary-fixed": "#DBEAFE",
        "on-error-container": "#93000a",
        "tertiary-fixed": "#dbe4e9",
        "on-secondary-fixed-variant": "#1E3A8A",
        "on-tertiary": "#ffffff",
        "primary": "#2563EB",
        "tertiary-fixed-dim": "#bfc8cd",
        "on-primary-container": "#DBEAFE",
        "error": "#ba1a1a",
        "surface": "#F8FAFC",
        "inverse-on-surface": "#EFF6FF",
        "on-surface-variant": "#475569",
        "surface-dim": "#BFDBFE",
        "on-primary-fixed-variant": "#1E40AF",
        "surface-container": "#EFF6FF",
        "on-secondary-container": "#1E3A8A",
        "on-primary-fixed": "#172554",
        "surface-container-low": "#F8FAFC",
        "secondary-container": "#BFDBFE",
        "secondary-fixed": "#DBEAFE",
        "on-primary": "#ffffff",
        "tertiary": "#1e262a",
        "on-tertiary-fixed-variant": "#3f484c",
        "tertiary-container": "#333c40",
        "surface-bright": "#FFFFFF",
        "surface-tint": "#2563EB",
        "inverse-primary": "#93C5FD",
        "on-secondary-fixed": "#172554",
        "on-secondary": "#ffffff",
        "surface-container-high": "#DBEAFE",
        "outline": "#64748B",
        "surface-container-lowest": "#ffffff",
        "inverse-surface": "#1E3A8A",
        "surface-container-highest": "#BFDBFE",
        "outline-variant": "#CBD5E1",
        "primary-container": "#1E40AF",
        "on-tertiary-fixed": "#141d20",
        "on-background": "#0F172A",
        "secondary": "#1D4ED8",
        "primary-fixed-dim": "#93C5FD",
        "on-error": "#ffffff",
        "surface-variant": "#E0E7FF",
        "secondary-fixed-dim": "#93C5FD",
        "background": "#F8FAFC",
        "on-surface": "#0F172A"
      },
      borderRadius: {
        "DEFAULT": "0.25rem",
        "lg": "0.5rem",
        "xl": "0.75rem",
        "full": "9999px"
      },
      spacing: {
        "sm": "8px",
        "gutter": "16px",
        "margin-desktop": "32px",
        "md": "16px",
        "xs": "4px",
        "xl": "32px",
        "margin-mobile": "16px",
        "lg": "24px",
        "base": "4px"
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'sans-serif'],
        "headline-sm": ["Inter", "sans-serif"],
        "label-sm": ["Inter", "sans-serif"],
        "body-md": ["Inter", "sans-serif"],
        "headline-lg-mobile": ["Inter", "sans-serif"],
        "headline-md": ["Inter", "sans-serif"],
        "display-lg": ["Inter", "sans-serif"],
        "label-md": ["Inter", "sans-serif"],
        "body-lg": ["Inter", "sans-serif"]
      },
      // Base tipográfica 14px: el texto de operación diaria no baja de
      // 14px. text-xs (788 usos: botones, tablas, etiquetas) sube de
      // 12px a 14px; label-md igual. label-sm queda en 12px solo para
      // microetiquetas. Los tamaños arbitrarios de 11–13px dentro de
      // <main> se suben a 14px en src/index.css (con excepciones
      // acotadas para insignias de 9–10px). La impresión restaura
      // text-xs a 12px en las áreas imprimibles (ver index.css).
      fontSize: {
        "xs": ["14px", { lineHeight: "20px" }],
        "headline-sm": ["20px", { lineHeight: "28px", fontWeight: "600" }],
        "label-sm": ["12px", { lineHeight: "16px", fontWeight: "500" }],
        "body-md": ["14px", { lineHeight: "20px", fontWeight: "400" }],
        "headline-lg-mobile": ["24px", { lineHeight: "30px", fontWeight: "600" }],
        "headline-md": ["24px", { lineHeight: "32px", fontWeight: "600" }],
        "display-lg": ["28px", { lineHeight: "36px", letterSpacing: "-0.01em", fontWeight: "600" }],
        "label-md": ["14px", { lineHeight: "20px", letterSpacing: "0.02em", fontWeight: "500" }],
        "body-lg": ["16px", { lineHeight: "24px", fontWeight: "400" }]
      }
    }
  },
  plugins: [],
}
