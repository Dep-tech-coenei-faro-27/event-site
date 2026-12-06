import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    // O painel mostra dados pessoais (emails, o registo de ações): regras só para esta pasta.
    // Nunca HTML vindo do servidor, nada guardado no browser, nada que sobreviva ao «sair».
    files: ['src/admin/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'O painel não guarda nada no browser.' },
        { name: 'sessionStorage', message: 'O painel não guarda nada no browser.' },
        { name: 'indexedDB', message: 'O painel não guarda nada no browser.' },
        { name: 'caches', message: 'O painel não guarda nada em cache de serviço.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'O painel nunca desenha HTML vindo do servidor: o texto vai sempre escapado.',
        },
        {
          selector: "AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]",
          message: 'O painel nunca desenha HTML vindo do servidor: o texto vai sempre escapado.',
        },
        {
          selector: "CallExpression[callee.property.name='insertAdjacentHTML']",
          message: 'O painel nunca desenha HTML vindo do servidor: o texto vai sempre escapado.',
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'navigator', property: 'serviceWorker', message: 'O painel não usa service workers.' },
        { object: 'window', property: 'localStorage', message: 'O painel não guarda nada no browser.' },
        { object: 'window', property: 'sessionStorage', message: 'O painel não guarda nada no browser.' },
        { object: 'globalThis', property: 'localStorage', message: 'O painel não guarda nada no browser.' },
        { object: 'globalThis', property: 'sessionStorage', message: 'O painel não guarda nada no browser.' },
        { object: 'globalThis', property: 'indexedDB', message: 'O painel não guarda nada no browser.' },
        { object: 'globalThis', property: 'caches', message: 'O painel não guarda nada em cache de serviço.' },
      ],
    },
  },
])
