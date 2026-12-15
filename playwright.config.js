const { defineConfig } = require('@playwright/test');
const path = require('node:path');
const os = require('node:os');

module.exports = defineConfig({
  testDir: './tests/ui',
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: 'http://127.0.0.1:4317',
    headless: true,
    viewport: { width: 1280, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write']
  },
  webServer: {
    command: 'COUNCIL_DATA_DIR=/tmp/council-ui-test node backend/server.js',
    url: 'http://127.0.0.1:4317/api/health',
    timeout: 30000,
    reuseExistingServer: !process.env.CI
  }
});
