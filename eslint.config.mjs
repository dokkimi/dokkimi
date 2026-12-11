// @ts-check
import eslint from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/out/**',
      '**/coverage/**',
      '**/.publish-staging/**',
      '**/.yarn/**',
      '**/storybook-static/**',
      '**/generated/**',
      '**/*.min.js',
      'shared/prisma/migrations/**',
      '**/.astro/**',
      'apps/landing/public/assets/consent-manager/**',
      '.dokkimi/**',
      '**/.next/**',
    ],
  },

  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  eslintPluginPrettierRecommended,

  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.jest,
      },
    },
  },

  {
    files: [
      '**/*.stories.{ts,tsx}',
      '**/*.spec.{ts,tsx}',
      '**/*.test.{ts,tsx}',
    ],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },

  {
    // Landing page scripts run in the browser as ES modules
    files: ['apps/landing/src/scripts/**/*.js'],
    languageOptions: {
      globals: globals.browser,
      sourceType: 'module',
    },
  },

  {
    files: [
      'scripts/**/*.{js,cjs,mjs}',
      'tools/**/*.{js,cjs}',
      '**/.storybook/**/*.{js,cjs,mjs,ts}',
    ],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
      sourceType: 'commonjs',
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  {
    files: [
      '**/*.d.ts',
      'services/test-validation-service/src/test-validation/assertion-validator.service.ts',
    ],
    rules: {
      '@typescript-eslint/no-empty-object-type': 'off',
    },
  },

  {
    files: [
      'apps/cli/src/lib/formatting.ts',
      'apps/cli/src/lib/run-display.ts',
      'apps/cli/src/lib/terminal.ts',
      'shared/nestjs/logging/colored-logger.service.ts',
    ],
    rules: {
      'no-control-regex': 'off',
    },
  },

  eslintConfigPrettier,

  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      curly: ['error', 'all'],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'prettier/prettier': ['error', { endOfLine: 'auto' }],
    },
  },
);
