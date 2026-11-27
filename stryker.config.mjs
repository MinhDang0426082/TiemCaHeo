export default {
  packageManager: 'npm',
  testRunner: 'vitest',
  coverageAnalysis: 'off',
  tempDirName: 'stryker-tmp',
  concurrency: 1,
  vitest: { related: false },
  testFiles: ['js/**/*.test.js'],
  reporters: ['html', 'clear-text', 'progress'],
  mutate: ['admin/products.js', 'js/app.js'],
};
