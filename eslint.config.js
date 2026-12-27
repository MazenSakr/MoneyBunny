// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'drizzle/*', 'src/db/migrations.ts'],
  },
  {
    rules: {
      // React Native renders text as-is; HTML entity escaping doesn't apply.
      'react/no-unescaped-entities': 'off',
    },
  },
]);
