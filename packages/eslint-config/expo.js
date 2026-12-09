import reactHooks from "eslint-plugin-react-hooks";
import { base } from "./base.js";

/** ESLint for the Expo app (apps/mobile). */
export const expo = [
  ...base,
  { ignores: ["**/.expo/**", "**/dist/**", "**/android/**", "**/ios/**", "expo-env.d.ts"] },
  {
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
];

export default expo;
