import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from 'vitest';

const frontend = resolve(__dirname, '..');
const PDFS = ['brochura.pdf', 'parceiros.pdf'];

test.each(PDFS)('%s existe em public/, é um PDF e cabe num download razoável', (nome) => {
  const caminho = resolve(frontend, 'public', nome);
  const inicio = readFileSync(caminho).subarray(0, 5).toString('latin1');
  expect(inicio).toBe('%PDF-');
  expect(statSync(caminho).size).toBeLessThan(8 * 1024 * 1024);
});

test('o nginx serve os PDFs com CSP próprio, antes da regra genérica de extensões', () => {
  const conf = readFileSync(resolve(frontend, 'nginx.conf.template'), 'utf8');
  const pdf = conf.indexOf('location ~ ^/(brochura|parceiros)\\.pdf$');
  const generica = conf.indexOf('location ~ \\.[A-Za-z0-9]+$');
  expect(pdf).toBeGreaterThan(-1);
  expect(generica).toBeGreaterThan(pdf);

  // O add_header de um location apaga os do server: o bloco tem de repetir todos.
  const bloco = conf.slice(pdf, conf.indexOf('\n    }', pdf));
  for (const cabecalho of [
    'Content-Security-Policy',
    'Strict-Transport-Security',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Cache-Control',
  ]) {
    expect(bloco).toContain(`add_header ${cabecalho} `);
  }
});
