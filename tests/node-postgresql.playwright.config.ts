import { defineConfig } from '@playwright/test';
import base from './postgresql.playwright.config';

export default defineConfig({
  ...base,
  testMatch: 'node-postgresql-integration.spec.ts',
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/node-postgresql' }]],
});
