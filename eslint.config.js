import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import * as firebaseRulesParser from '@firebase/eslint-plugin-security-rules/parser';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: ['dist/**/*', 'hosting-app/**/*', 'node_modules/**/*', 'public/**/*', 'hosting-api/**/*', '.aistudio/**/*']
  },
  // Quy tắc Firestore
  {
    files: ['firestore.rules'],
    languageOptions: {
      parser: firebaseRulesParser,
    },
    plugins: {
      '@firebase/security-rules': firebaseRulesPlugin
    },
    rules: {
      ...firebaseRulesPlugin.configs['flat/recommended'].rules
    }
  },
  // v11.20: kiểm tra cả mã TypeScript/React (trước đây chỉ kiểm tra firestore.rules).
  // Lỗi thật (hook gọi sai chỗ, code không chạy tới, so sánh sai…) là "error"; thói quen cũ của mã (any, biến thừa) là "warn"
  // để sửa dần mà không chặn build.
  ...tseslint.configs.recommended.map(c => ({ ...c, files: ['**/*.{ts,tsx,js,mjs}'] })),
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-unused-expressions': 'warn',
      '@typescript-eslint/ban-ts-comment': 'warn',
      '@typescript-eslint/no-require-imports': 'warn',
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'prefer-const': 'warn',
    }
  }
];
