import js from '@eslint/js';
import babelParser from '@babel/eslint-parser';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import { builtinModules } from 'node:module';

export default [
  { ignores: ['node_modules/**', 'dist/**', 'electron-dist/**', 'renderer-dist/**', 'coverage/**', 'resources/**'] },
  {
    files: ['**/*.{js,mjs}'],
    ...js.configs.recommended,
    languageOptions: { globals: globals.node },
    rules: { ...js.configs.recommended.rules, 'no-empty': ['error', { allowEmptyCatch: true }] }
  },
  {
    files: ['shared/**/*.ts', 'electron/**/*.ts', 'ui/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    ...js.configs.recommended,
    languageOptions: {
      parser: babelParser,
      parserOptions: { requireConfigFile: false, babelOptions: { parserOpts: { plugins: ['typescript', 'jsx'] } } },
      globals: { ...globals.node, ...globals.browser }
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }]
    }
  },
  {
    files: ['ui/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules, 'react-hooks/exhaustive-deps': 'error' }
  },
  {
    files: ['ui/**/*.tsx'],
    plugins: { 'react-refresh': reactRefresh },
    rules: { 'react-refresh/only-export-components': ['error', { allowConstantExport: true }] }
  },
  {
    files: ['ui/**/*.{ts,tsx}', 'shared/**/*.ts'],
    ignores: ['ui/vite.config.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['electron', '@electron/remote', ...builtinModules],
          patterns: ['node:*', '**/electron/**']
        }
      ],
      'no-restricted-globals': ['error', 'require', 'process', 'Buffer']
    }
  },
  prettier
];
