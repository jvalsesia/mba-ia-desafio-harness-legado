import js from '@eslint/js'
import globals from 'globals'
import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'

// G5: leitura de ambiente só em src/config. Os seletores ficam num único array
// para que novas regras (R1 do F10) entrem na mesma entrada de no-restricted-syntax.
const ENV = 'G5: import.meta.env e process.env só em web/src/config'
const nomeProcess = "/^(globalThis|global|window|self)$/"

const seletoresG5 = [
  // process.env, process['env'], process[`env`]
  "MemberExpression[object.name='process'][computed=false][property.name='env']",
  "MemberExpression[object.name='process'][property.value='env']",
  "MemberExpression[object.name='process'][property.type='TemplateLiteral'][property.quasis.0.value.cooked='env']",
  // globalThis.process.env, global.process.env e as variações com colchetes
  `MemberExpression[object.type='MemberExpression'][object.object.name=${nomeProcess}][object.property.name='process'][property.name='env']`,
  `MemberExpression[object.type='MemberExpression'][object.object.name=${nomeProcess}][object.property.name='process'][property.value='env']`,
  `MemberExpression[object.type='MemberExpression'][object.object.name=${nomeProcess}][object.property.value='process'][property.name='env']`,
  `MemberExpression[object.type='MemberExpression'][object.object.name=${nomeProcess}][object.property.value='process'][property.value='env']`,
  // const { env } = process (e process dentro de globalThis)
  "VariableDeclarator[init.name='process'] > ObjectPattern > Property[key.name='env']",
  "VariableDeclarator[init.name='process'] > ObjectPattern > Property[key.value='env']",
  "AssignmentExpression[right.name='process'] > ObjectPattern > Property[key.name='env']",
  "AssignmentExpression[right.name='process'] > ObjectPattern > Property[key.value='env']",
  "VariableDeclarator[init.type='MemberExpression'][init.property.name='process'] > ObjectPattern > Property[key.name='env']",
  "Property[key.name='process'] > ObjectPattern > Property[key.name='env']",
  // import { env } from 'process' e 'node:process'
  "ImportDeclaration[source.value=/^(node:)?process$/] > ImportSpecifier[imported.name='env']",
  "ImportDeclaration[source.value=/^(node:)?process$/] > ImportSpecifier[imported.value='env']",
  // import.meta.env, import.meta['env'] e const { env } = import.meta
  "MemberExpression[object.type='MetaProperty'][computed=false][property.name='env']",
  "MemberExpression[object.type='MetaProperty'][property.value='env']",
  "VariableDeclarator[init.type='MetaProperty'] > ObjectPattern > Property[key.name='env']",
  "VariableDeclarator[init.type='MetaProperty'] > ObjectPattern > Property[key.value='env']",
].map((selector) => ({ selector, message: ENV }))

export default defineConfig(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
    linterOptions: {
      // Comentários eslint-disable não desligam regra nenhuma: viram aviso (G2).
      noInlineConfig: true,
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { vars: 'all', args: 'all', caughtErrors: 'all' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': true,
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': false,
        },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/config/**'],
    rules: {
      'no-restricted-syntax': ['error', ...seletoresG5],
    },
  },
)
