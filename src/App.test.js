import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('catch-all route preserves protected and public route definitions', async () => {
  const source = await readFile(new URL('./App.jsx', import.meta.url), 'utf8');

  assert.match(source, /import NotFound from '\.\/pages\/NotFound';/);
  assert.match(source, /<Route path="\*" element={<NotFound \/>} \/>/);
  assert.ok(source.indexOf('<Route path="*"') > source.lastIndexOf('</Route>'));

  const validRoutes = [
    '/', '/login', '/forgot-password', '/register', '/verify-email',
    '/dashboard', '/live-map', '/notifications', '/report-accident',
    '/report-hazard', '/emergency-sos', '/analytics', '/profile', '/admin'
  ];
  for (const route of validRoutes) {
    assert.match(source, new RegExp('path="' + route.replace('/', '\\/') + '"'));
  }

  assert.ok(source.includes('<Route element={<RequireAuth />}'));
  assert.ok(source.includes('<Route element={<RequireAdmin />}'));
  assert.ok(source.includes('<Route path="/admin" element={<AdminDashboard />} />'));
});

test('404 component includes accessible heading and home navigation', async () => {
  const source = await readFile(new URL('./pages/NotFound.jsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('./pages/NotFound.css', import.meta.url), 'utf8');

  assert.match(source, /Page Not Found/);
  assert.match(source, /aria-labelledby="not-found-title"/);
  assert.match(source, /<Link to="\/"[^>]*not-found-home/);
  assert.match(source, /Return to Home/);
  assert.match(css, /@media \(max-width: 480px\)/);
  assert.match(css, /var\(--bg-primary\)/);
  assert.match(css, /var\(--accent-teal\)/);
});
