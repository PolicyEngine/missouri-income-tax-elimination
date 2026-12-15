import { createRequire } from 'node:module';
import type { NextConfig } from 'next';
import { afterEach, expect, test, vi } from 'vitest';

const loadConfig = createRequire(import.meta.url);
const configPath = loadConfig.resolve('../next.config.js');
const basePath = '/us/missouri-income-tax-elimination';
const publicUrl = `https://www.policyengine.org${basePath}`;
const has = [{
  type: 'header',
  key: 'x-forwarded-host',
  value: 'missouri-income-tax-elimination\\.vercel\\.app',
}];

afterEach(() => {
  vi.unstubAllEnvs();
  delete loadConfig.cache[configPath];
});

test.each([basePath, ''])('declares direct-host redirects with NEXT_PUBLIC_BASE_PATH=%j', async (configuredPath) => {
  vi.stubEnv('NEXT_PUBLIC_BASE_PATH', configuredPath);
  const config: NextConfig = loadConfig(configPath);

  expect(config.basePath).toBe(configuredPath || undefined);
  expect(await config.redirects?.()).toEqual([
    { source: '/', basePath: false, has, destination: publicUrl, permanent: true },
    { source: '/', has, destination: publicUrl, permanent: true },
    { source: '/:path*', has, destination: `${publicUrl}/:path*`, permanent: true },
  ]);
});
