import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from 'vitest';

const frontend = resolve(__dirname, '..');
const CABECALHOS_PDF = [
  'Content-Security-Policy',
  'Strict-Transport-Security',
  'X-Content-Type-Options',
  'Referrer-Policy',
  'Permissions-Policy',
  'Cache-Control',
];

test('o nginx serve os PDFs com CSP próprio, antes da regra genérica de extensões', () => {
  const conf = readFileSync(resolve(frontend, 'nginx.conf.template'), 'utf8');
  const pdf = conf.indexOf('location ~ ^/([a-z0-9][a-z0-9-]*/)?[a-z0-9][a-z0-9-]*\\.pdf$');
  const generica = conf.indexOf('location ~ \\.[A-Za-z0-9]+$');
  expect(pdf).toBeGreaterThan(-1);
  expect(generica).toBeGreaterThan(pdf);

  // O add_header de um location apaga os do server: o bloco tem de repetir todos.
  const bloco = conf.slice(pdf, conf.indexOf('\n    }', pdf));
  for (const cabecalho of CABECALHOS_PDF) {
    expect(bloco).toContain(`add_header ${cabecalho} `);
  }
  expect(bloco).toContain("object-src 'self'");
});

test('os PDFs vêm todos do backend, sem reserva na imagem do site', () => {
  const conf = readFileSync(resolve(frontend, 'nginx.conf.template'), 'utf8');
  const pdf = conf.indexOf('location ~ ^/([a-z0-9][a-z0-9-]*/)?[a-z0-9][a-z0-9-]*\\.pdf$');
  const bloco = conf.slice(pdf, conf.indexOf('\n    }', pdf));
  // Sem passar pela regra genérica `/api/` (o nome fica no endereço).
  expect(bloco).toContain('proxy_pass $backend/api/files$uri;');
  expect(bloco).toContain('proxy_hide_header Cache-Control;');
  expect(conf).not.toContain('pdf_da_imagem');
});

test('o envio do painel pode passar do limite geral, só nessa rota', () => {
  const conf = readFileSync(resolve(frontend, 'nginx.conf.template'), 'utf8');
  const api = conf.indexOf('location ^~ /api/ {');
  const envio = conf.indexOf('location ~ ^/api/admin/files(/[^/]+)?(/[^/]+)?$');
  const fimApi = conf.indexOf('location ^~ /media/');
  // Dentro do `^~ /api/`: um prefixo `^~` impede que as expressões regulares de fora sejam avaliadas.
  expect(envio).toBeGreaterThan(api);
  expect(envio).toBeLessThan(fimApi);
  const bloco = conf.slice(envio, conf.indexOf('\n        }', envio));
  expect(bloco).toContain('client_max_body_size 26m;');
  // 25 MB de ficheiro (PUBLIC_FILE_MAX_BYTES) mais o formulário.
  expect(conf.match(/client_max_body_size 26m;/g)).toHaveLength(1);
});

test('o nginx deixa o Chrome abrir o ficheiro de um comprovativo (CSP próprio, dentro de /api/)', () => {
  const conf = readFileSync(resolve(frontend, 'nginx.conf.template'), 'utf8');
  const api = conf.indexOf('location ^~ /api/ {');
  const ficheiro = conf.indexOf('location ~ ^/api/admin/students/proofs/[0-9]+/file$');
  const fimApi = conf.indexOf('location ^~ /media/');
  // Dentro do `^~ /api/`: um prefixo `^~` impede que as expressões regulares de fora sejam avaliadas.
  expect(api).toBeGreaterThan(-1);
  expect(ficheiro).toBeGreaterThan(api);
  expect(ficheiro).toBeLessThan(fimApi);

  const bloco = conf.slice(ficheiro, conf.indexOf('\n        }', ficheiro));
  expect(bloco).toContain("object-src 'self'");
  expect(bloco).toContain('proxy_pass');
  // O add_header de um location apaga os do server: o bloco tem de repetir todos.
  for (const cabecalho of [
    'Content-Security-Policy',
    'Strict-Transport-Security',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'X-Robots-Tag',
  ]) {
    expect(bloco).toContain(`add_header ${cabecalho} `);
  }
  // Sem add_header de Cache-Control: o `no-store` do backend (dados pessoais) passa tal como vem.
  expect(bloco).not.toContain('Cache-Control');
});
