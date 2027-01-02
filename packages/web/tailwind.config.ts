import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: "#F6F2E9",
        stock: "#FCF9F2",
        ruled: "#EDE6D8",
        ink: "#151412",
        inkSecondary: "#4B473F",
        inkMuted: "#6E685E",
        hairline: "#D5CCB9",
        stampGreen: "#14532D",
        stampGreenWash: "#E7F0EA",
        stampRed: "#991B1B",
        stampRedWash: "#F7E9E9",
      },
      fontFamily: {
        serif: ["var(--font-serif)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        ledger: "3px 3px 0px #151412",
        ledgerSm: "2px 2px 0px #151412",
      },
    },
  },
  plugins: [],
};
export default config;
