import { describe, expect, it } from 'vitest';
import {
  FOLDER_PATTERN,
  InvalidResponseError,
  NAME_PATTERN,
  baseName,
  formatSize,
  joinName,
  looksLikePdf,
  parseFile,
  suggestName,
} from './filesApi';

describe('suggestName: o nome sugerido a partir do ficheiro escolhido', () => {
  it.each([
    ['brochura.pdf', 'brochura'],
    ['Brochura Final (2).pdf', 'brochura-final-2'],
    ['Guia de Parceiros 2027.PDF', 'guia-de-parceiros-2027'],
    ['Relatório de Atividades – Edição Ç.pdf', 'relatorio-de-atividades-edicao-c'],
    ['  --a__b--.pdf', 'a-b'],
    ['sem extensão', 'sem-extensao'],
    ['nome.com.pontos.pdf', 'nome-com-pontos'],
  ])('%s → %s', (file, name) => {
    expect(suggestName(file)).toBe(name);
  });

  it('o que sugere é sempre um nome que o servidor aceita (ou vazio)', () => {
    for (const file of ['A.pdf', '9.pdf', 'x'.repeat(200) + '.pdf', 'ção.pdf', '(1).pdf', '日本語.pdf', '---.pdf']) {
      const name = suggestName(file);
      expect(name === '' || NAME_PATTERN.test(name), `${file} → ${name}`).toBe(true);
    }
  });

  it('corta nos 60 caracteres sem deixar um hífen no fim', () => {
    const name = suggestName(`${'a'.repeat(59)} b.pdf`);
    expect(name).toBe('a'.repeat(59));
    expect(suggestName('a'.repeat(100) + '.pdf')).toHaveLength(60);
  });
});

describe('NAME_PATTERN', () => {
  it.each(['a', 'brochura', 'guia-2027', '9', 'a-b-c', 'x'.repeat(60)])('aceita %s', (name) => {
    expect(NAME_PATTERN.test(name)).toBe(true);
  });
  it.each(['', 'Brochura', 'bro chura', 'brochura.pdf', '-a', 'a-', 'a/b', '..', 'é', 'x'.repeat(61), 'a\n'])('recusa %j', (name) => {
    expect(NAME_PATTERN.test(name)).toBe(false);
  });
});

describe('looksLikePdf e formatSize', () => {
  it('um PDF pelo tipo ou pela extensão', () => {
    expect(looksLikePdf(new File(['x'], 'a.pdf', { type: '' }))).toBe(true);
    expect(looksLikePdf(new File(['x'], 'a', { type: 'application/pdf' }))).toBe(true);
    expect(looksLikePdf(new File(['x'], 'a.PDF'))).toBe(true);
    expect(looksLikePdf(new File(['x'], 'a.png', { type: 'image/png' }))).toBe(false);
  });
  it('o tamanho em palavras', () => {
    expect(formatSize(500)).toBe('500 B');
    expect(formatSize(2048)).toBe('2 kB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5 MB');
  });
});

describe('parseFile', () => {
  const RAW = {
    name: 'brochura',
    folder: null,
    url_path: '/brochura.pdf',
    size_bytes: 10,
    created_at: '2026-12-12T10:00:00Z',
    updated_at: '2026-12-12T11:00:00Z',
    by_name: null,
  };
  it('lê um ficheiro, com a pessoa que o enviou por preencher', () => {
    const file = parseFile(RAW);
    expect(file).toMatchObject({ name: 'brochura', urlPath: '/brochura.pdf', sizeBytes: 10, byName: null });
    expect(file.updatedAt.toISOString()).toBe('2026-12-12T11:00:00.000Z');
    expect(file).toMatchObject({ folder: null });
  });
  it('lê a pasta', () => {
    expect(parseFile({ ...RAW, name: 'documentos/guia', folder: 'documentos' })).toMatchObject({ folder: 'documentos' });
  });
  it('uma resposta mal formada é um erro, não dados a meio', () => {
    expect(() => parseFile({ ...RAW, size_bytes: '10' })).toThrow(InvalidResponseError);
    expect(() => parseFile(null)).toThrow(InvalidResponseError);
    expect(() => parseFile({ ...RAW, updated_at: 'ontem' })).toThrow(InvalidResponseError);
    expect(() => parseFile({ ...RAW, size_bytes: null })).toThrow(InvalidResponseError);
  });
});

describe('pastas', () => {
  it('junta e separa a pasta do nome', () => {
    expect(joinName('documentos', 'guia')).toBe('documentos/guia');
    expect(joinName(null, 'guia')).toBe('guia');
    expect(baseName('documentos/guia')).toBe('guia');
    expect(baseName('guia')).toBe('guia');
  });
  it('o nome de uma pasta tem a mesma forma que o de um ficheiro', () => {
    expect(FOLDER_PATTERN.test('documentos')).toBe(true);
    expect(FOLDER_PATTERN.test('Documentos')).toBe(false);
    expect(FOLDER_PATTERN.test('a/b')).toBe(false);
  });
});
