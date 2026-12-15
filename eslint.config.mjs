import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Общий flat-config для монорепы: API и пакеты — CommonJS TypeScript. */
export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-test/**',
      '**/coverage/**',
      '**/.turbo/**',
      '**/.tmp/**',
      '**/.pnpm-store/**',
      '**/.npm-cache/**',
      '**/.swc-cache/**',
      '**/.tools/**',
      'packages/api-client/src/types.gen.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    files: ['**/*.ts'],
    rules: {
      // Проект компилируется в CommonJS: require() в entrypoint/скриптах легитимен.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    files: ['**/tests/**/*.ts'],
    rules: {
      // В тестах ответы API проверяются через any-поля JSON-ответов.
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
