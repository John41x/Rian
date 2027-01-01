// Builds the static dashboard into dist/ with the backend URL baked in.
// Usage: RIAN_API_URL=https://api.example.com node scripts/build-web.mjs
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const DEFAULT_API_URL = 'http://localhost:8000';
const PLACEHOLDER = '<meta name="rian-api-url" content="" />';

const raw = process.env.RIAN_API_URL?.trim();
if (!raw) console.warn(`RIAN_API_URL is not set; using ${DEFAULT_API_URL}`);
const url = new URL(raw || DEFAULT_API_URL);
if (!['http:', 'https:'].includes(url.protocol)) {
  throw new Error(`RIAN_API_URL must be http(s), got ${url.protocol}`);
}
const apiUrl = url.href.replace(/\/+$/, '').replaceAll('&', '&amp;').replaceAll('"', '&quot;');

const html = readFileSync('public/index.html', 'utf8');
if (!html.includes(PLACEHOLDER)) {
  throw new Error('rian-api-url meta tag not found in public/index.html');
}

rmSync('dist', { recursive: true, force: true });
cpSync('public', 'dist', { recursive: true });
writeFileSync('dist/index.html', html.replace(PLACEHOLDER, () => PLACEHOLDER.replace('""', `"${apiUrl}"`)));
console.log(`Built dist/ (API: ${apiUrl})`);
