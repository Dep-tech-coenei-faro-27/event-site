import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

const frontend = resolve(__dirname, '..');
const read = (file: string) => readFileSync(resolve(frontend, file), 'utf8');

test('a página não pede nada a outros sites (o CSP do nginx também não o deixa)', () => {
  expect(read('index.html')).not.toMatch(/(href|src)=["'](https?:)?\/\//);
  const csp = read('nginx.conf.template').match(/add_header Content-Security-Policy "default-src 'self';[^"]*"/)![0];
  expect(csp).toContain("style-src 'self' 'unsafe-inline';");
  expect(csp).toContain("font-src 'self';");
});

test('cada letra que o CSS pede vem do próprio site', () => {
  const src = resolve(frontend, 'src');
  const sheets = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'));
  const asked = new Set(
    sheets.flatMap((file) =>
      [...readFileSync(join(src, file), 'utf8').matchAll(/font-family:\s*['"]?([A-Z][A-Za-z]*)/g)].map((m) => m[1]),
    ),
  );
  expect([...asked].sort()).toEqual(['Montserrat', 'Poppins']);

  const imports = [...read('src/index.css').matchAll(/@import '(@fontsource\/[^']+)';/g)].map((m) => m[1]);
  for (const family of asked) {
    const served = imports.filter((path) => path.startsWith(`@fontsource/${family.toLowerCase()}/`));
    expect(served.length, family).toBeGreaterThan(0);
    for (const path of served) expect(existsSync(resolve(frontend, 'node_modules', path)), path).toBe(true);
  }
});
