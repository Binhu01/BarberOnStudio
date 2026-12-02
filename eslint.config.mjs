import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
 { ignores: ["_legacy/**", "node_modules/**", ".next/**", ".test-artifacts/**", "apps/mobile/.test-artifacts/**", "apps/mobile/.expo/**"] },
 ...nextCoreWebVitals,
 ...nextTypescript,
 { files: ["scripts/**/*.js", "check_user_email.js"], languageOptions: { sourceType: "commonjs" }, rules: { "@typescript-eslint/no-require-imports": "off" } },
];

export default eslintConfig;
