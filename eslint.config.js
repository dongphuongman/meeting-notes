// Cấu hình phẳng (flat config) cho ESLint 9. Chạy được vì package.json là "type": "module".
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: ['dist/**', 'release/**', 'node_modules/**', 'coverage/**', 'playwright-report/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Mã main process + test + script Node.
    files: ['electron/**/*.ts', 'test/**/*.ts', 'scripts/**/*.{ts,mjs}', '*.config.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    // Mã renderer chạy trong DOM.
    files: ['src/**/*.ts', 'public/**/*.js'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    // Worklet chạy trong AudioWorkletGlobalScope — có bộ global riêng.
    files: ['public/pcm-worklet.js'],
    languageOptions: {
      globals: {
        AudioWorkletProcessor: 'readonly',
        registerProcessor: 'readonly',
        sampleRate: 'readonly',
        currentTime: 'readonly',
        currentFrame: 'readonly',
      },
    },
  },
  {
    rules: {
      // Cấm localStorage/sessionStorage ở mọi nơi (luật dự án).
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'Không dùng localStorage — luật dự án.' },
        { name: 'sessionStorage', message: 'Không dùng sessionStorage — luật dự án.' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
);
