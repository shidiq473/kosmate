import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "var(--color-bg-canvas)",
        surface: "var(--color-bg-surface)",
        muted: "var(--color-bg-muted)",
        border: "var(--color-border)",
        forest: {
          DEFAULT: "var(--color-primary)",
          hover: "var(--color-primary-hover)",
          subtle: "var(--color-primary-subtle)",
        },
        sage: {
          DEFAULT: "var(--color-accent-sage)",
          soft: "var(--color-accent-sage-soft)",
        },
        ink: {
          DEFAULT: "var(--color-text-primary)",
          secondary: "var(--color-text-secondary)",
          muted: "var(--color-text-muted)",
        },
        status: {
          success: "var(--color-success)",
          "success-bg": "var(--color-success-subtle)",
          warning: "var(--color-warning)",
          "warning-bg": "var(--color-warning-subtle)",
          danger: "var(--color-danger)",
          "danger-bg": "var(--color-danger-subtle)",
        },
      },
      fontFamily: {
        sans: ["var(--font-plus-jakarta)", "Inter", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
