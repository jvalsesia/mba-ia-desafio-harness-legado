// Testes do agregador dos gates. Não rodam tsc, ESLint, Vitest, dependency-cruiser
// nem knip: leem saídas capturadas em ./fixtures (caminhos absolutos trocados por /repo).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  collapseAndSort,
  decideStep,
  exitCodeFor,
  formatCrash,
  formatViolation,
  headerLabel,
  headerLine,
  limitLines,
} from './report.mjs'
import {
  normalizePath,
  parseDepcruise,
  parseEslint,
  parseKnip,
  parseTsc,
  parseVitest,
  ruleIdFrom,
} from './parsers.mjs'

const ler = (nome) => readFileSync(new URL(`./fixtures/${nome}`, import.meta.url), 'utf8')
const ROOT = '/repo'

const linhas = (parsed) => parsed.violations.map(formatViolation)

// tsc

test('tsc: extrai um G1 por arquivo', () => {
  const r = parseTsc(ler('tsc-errors.txt'), { root: ROOT })
  assert.equal(r.crashed, false)
  assert.deepEqual(
    [...new Set(linhas(r))].sort(),
    ['G1 api/src/http/errors.ts', 'G1 api/src/services/gate-probe.ts'],
  )
})

test('tsc: saída limpa não gera violação', () => {
  const r = parseTsc(ler('tsc-limpo.txt'), { root: ROOT })
  assert.deepEqual(r, { violations: [], details: [], crashed: false })
})

test('tsc: erro sem arquivo vira falha da ferramenta', () => {
  const r = parseTsc(ler('tsc-sem-arquivo.txt'), { root: ROOT })
  assert.equal(r.crashed, true)
  assert.deepEqual(r.violations, [])
})

// ESLint

test('eslint: no-unused-vars e no-explicit-any viram G2', () => {
  const dados = [
    {
      filePath: '/repo/api/src/services/x.ts',
      messages: [
        { ruleId: '@typescript-eslint/no-unused-vars', severity: 2, message: "'a' is defined but never used.", line: 1, column: 1 },
        { ruleId: '@typescript-eslint/no-explicit-any', severity: 2, message: 'Unexpected any. Specify a different type.', line: 2, column: 5 },
      ],
    },
  ]
  const r = parseEslint(JSON.stringify(dados), { root: ROOT })
  assert.deepEqual(linhas(r), ['G2 api/src/services/x.ts', 'G2 api/src/services/x.ts'])
  assert.deepEqual([...new Set(linhas(r))], ['G2 api/src/services/x.ts'])
})

test('eslint: saída real traz G2 e G5 com caminhos relativos', () => {
  const r = parseEslint(ler('eslint-findings.json'), { root: ROOT })
  assert.equal(r.crashed, false)
  const unicas = new Set(linhas(r))
  assert.ok(unicas.has('G2 api/src/http/errors.ts'))
  assert.ok(unicas.has('G5 api/src/http/middlewares/auth.ts'))
  assert.ok(![...unicas].some((l) => l.includes('/repo')))
})

test('eslint: arquivo sem mensagens não gera violação', () => {
  const r = parseEslint(ler('eslint-clean.json'), { root: ROOT })
  assert.equal(r.crashed, false)
  assert.deepEqual(r.violations, [])
})

test('eslint: mensagem com prefixo G5 vira G5', () => {
  const dados = [{ filePath: '/repo/web/src/a.ts', messages: [{ ruleId: 'no-restricted-syntax', severity: 2, message: 'G5: process.env só em api/src/config', line: 3, column: 1 }] }]
  assert.deepEqual(linhas(parseEslint(JSON.stringify(dados), { root: ROOT })), ['G5 web/src/a.ts'])
})

test('eslint: prefixo R1 também é reconhecido', () => {
  const dados = [{ filePath: '/repo/api/src/a.ts', messages: [{ ruleId: 'no-restricted-syntax', severity: 2, message: 'R1: regra do projeto', line: 1, column: 1 }] }]
  assert.deepEqual(linhas(parseEslint(JSON.stringify(dados), { root: ROOT })), ['R1 api/src/a.ts'])
})

test('eslint: warning conta como violação', () => {
  const dados = [{ filePath: '/repo/api/src/a.ts', messages: [{ ruleId: null, severity: 1, message: "'// eslint-disable-next-line' has no effect", line: 1, column: 1 }] }]
  assert.deepEqual(linhas(parseEslint(JSON.stringify(dados), { root: ROOT })), ['G2 api/src/a.ts'])
})

test('eslint: erro de parse (fatal) vira G2', () => {
  const dados = [{ filePath: '/repo/api/src/a.ts', messages: [{ ruleId: null, fatal: true, severity: 2, message: 'Parsing error: Unexpected token', line: 1, column: 1 }] }]
  assert.deepEqual(linhas(parseEslint(JSON.stringify(dados), { root: ROOT })), ['G2 api/src/a.ts'])
})

test('eslint: saída que não é JSON é falha da ferramenta', () => {
  assert.equal(parseEslint('Error: Cannot find module', { root: ROOT }).crashed, true)
  assert.equal(parseEslint('', { root: ROOT }).crashed, true)
  assert.equal(parseEslint('{"a":1}', { root: ROOT }).crashed, true)
})

// Vitest

test('vitest: arquivo com teste falho vira G3', () => {
  const r = parseVitest(ler('vitest-failed.json'), { root: ROOT })
  assert.equal(r.crashed, false)
  assert.deepEqual(linhas(r), ['G3 api/src/services/gate-probe.test.ts'])
})

test('vitest: tudo passando não gera violação', () => {
  const r = parseVitest(ler('vitest-clean.json'), { root: ROOT })
  assert.deepEqual(r.violations, [])
  assert.equal(r.crashed, false)
})

test('vitest: saída malformada é falha da ferramenta', () => {
  assert.equal(parseVitest('não é json', { root: ROOT }).crashed, true)
  assert.equal(parseVitest('{"success":false,"testResults":[]}', { root: ROOT }).crashed, true)
})

// dependency-cruiser

test('depcruise: regra G4 vira G4 no arquivo de origem', () => {
  const r = parseDepcruise(ler('depcruise-violations.json'), { root: ROOT })
  assert.equal(r.crashed, false)
  const unicas = new Set(linhas(r))
  assert.ok(unicas.has('G4 api/src/http/routes/health.ts'))
  assert.ok(unicas.has('G6 api/src/services/ticket-service.ts'))
  assert.ok(unicas.has('G7 api/src/http/routes/tickets.ts'))
})

test('depcruise: ciclo gera uma linha por membro', () => {
  const r = parseDepcruise(ler('depcruise-cycle.json'), { root: ROOT })
  assert.deepEqual(
    [...new Set(linhas(r))].sort(),
    ['G9 api/src/services/a.ts', 'G9 api/src/services/b.ts', 'G9 api/src/services/c.ts'],
  )
})

test('depcruise: ciclo de dois módulos', () => {
  const dados = { summary: { violations: [{ type: 'cycle', from: 'web/src/x.ts', to: 'web/src/y.ts', rule: { severity: 'error', name: 'G9-sem-ciclo' }, cycle: [{ name: 'web/src/y.ts' }, { name: 'web/src/x.ts' }] }] } }
  assert.deepEqual([...new Set(linhas(parseDepcruise(JSON.stringify(dados), { root: ROOT })))].sort(), ['G9 web/src/x.ts', 'G9 web/src/y.ts'])
})

test('depcruise: nome de regra sem prefixo é falha', () => {
  const r = parseDepcruise(ler('depcruise-unknown-rule.json'), { root: ROOT })
  assert.equal(r.crashed, true)
})

test('depcruise: regra R1 é reconhecida e saída limpa não gera violação', () => {
  const dados = { summary: { violations: [{ type: 'dependency', from: 'api/src/a.ts', to: 'api/src/b.ts', rule: { severity: 'error', name: 'R1-regra' } }] } }
  assert.deepEqual(linhas(parseDepcruise(JSON.stringify(dados), { root: ROOT })), ['R1 api/src/a.ts'])
  assert.deepEqual(parseDepcruise(ler('depcruise-clean.json'), { root: ROOT }).violations, [])
})

test('depcruise: saída malformada é falha da ferramenta', () => {
  assert.equal(parseDepcruise('Error: ENOENT', { root: ROOT }).crashed, true)
})

// knip

test('knip: arquivo, export e tipo sem uso viram G10', () => {
  const r = parseKnip(ler('knip-findings.json'), { root: ROOT, base: 'api' })
  assert.equal(r.crashed, false)
  const unicas = new Set(linhas(r))
  assert.ok(unicas.has('G10 api/src/utils/legacy-sla.ts'))
  assert.ok(unicas.has('G10 api/src/integrations/ai-client.ts'))
  assert.ok(unicas.has('G10 api/src/domain/ticket.ts'))
})

test('knip: membro de enum sem uso vira G10 no arquivo', () => {
  const r = parseKnip(ler('knip-enum.json'), { root: ROOT, base: 'api' })
  assert.deepEqual(linhas(r), ['G10 api/src/domain/status.ts'])
})

test('knip: dependência sem uso traz o nome', () => {
  const dep = parseKnip(ler('knip-findings.json'), { root: ROOT, base: 'api' })
  assert.ok(linhas(dep).includes('G10 api/package.json lodash'))
  const dev = parseKnip(ler('knip-dev-dependency.json'), { root: ROOT, base: 'web' })
  assert.deepEqual(linhas(dev), ['G10 web/package.json is-odd'])
})

test('knip: saída limpa e malformada', () => {
  assert.deepEqual(parseKnip(ler('knip-clean.json'), { root: ROOT, base: 'api' }).violations, [])
  assert.equal(parseKnip('', { root: ROOT, base: 'api' }).crashed, true)
  assert.equal(parseKnip('[]', { root: ROOT, base: 'api' }).crashed, true)
})

// caminhos e IDs

test('normaliza caminhos absolutos e com barra invertida', () => {
  assert.equal(normalizePath('/repo/api/src/a.ts', { root: '/repo' }), 'api/src/a.ts')
  assert.equal(normalizePath('C:\\repo\\web\\src\\a.tsx', { root: 'C:\\repo' }), 'web/src/a.tsx')
  assert.equal(normalizePath('api\\src\\a.ts', { root: '/repo' }), 'api/src/a.ts')
  assert.equal(normalizePath('./src/a.ts', { base: 'api' }), 'api/src/a.ts')
  assert.equal(normalizePath('src/a.ts', { base: 'web' }), 'web/src/a.ts')
  assert.equal(normalizePath('web/../api/src/a.ts', { root: '/repo' }), 'api/src/a.ts')
})

test('ruleIdFrom lê só o token inicial', () => {
  assert.equal(ruleIdFrom('G4-http-sem-banco'), 'G4')
  assert.equal(ruleIdFrom('G10: algo'), 'G10')
  assert.equal(ruleIdFrom('R3 nome'), 'R3')
  assert.equal(ruleIdFrom('no-circular'), null)
  assert.equal(ruleIdFrom('Unexpected any. G5 no meio'), null)
  assert.equal(ruleIdFrom('G5x'), null)
})

// relatório

test('remove linhas duplicadas e ordena por passo e caminho', () => {
  const entradas = [
    { step: 5, file: 'api/src/z.ts', line: 'G4 api/src/z.ts' },
    { step: 2, file: 'api/src/b.ts', line: 'G2 api/src/b.ts' },
    { step: 2, file: 'api/src/a.ts', line: 'G2 api/src/a.ts' },
    { step: 2, file: 'api/src/b.ts', line: 'G2 api/src/b.ts' },
    { step: 7, file: 'api/src/a.ts', line: 'G10 api/src/a.ts' },
    { step: 7, file: 'api/package.json', line: 'G10 api/package.json lodash' },
    { step: 3, file: '', line: 'GATES eslint falhou ao executar' },
  ]
  assert.deepEqual(collapseAndSort(entradas), [
    'G2 api/src/a.ts',
    'G2 api/src/b.ts',
    'GATES eslint falhou ao executar',
    'G4 api/src/z.ts',
    'G10 api/package.json lodash',
    'G10 api/src/a.ts',
  ])
})

test('formata linhas de violação e de falha', () => {
  assert.equal(formatViolation({ ruleId: 'G1', file: 'api/src/a.ts' }), 'G1 api/src/a.ts')
  assert.equal(formatViolation({ ruleId: 'G10', file: 'api/package.json', dependency: 'left-pad' }), 'G10 api/package.json left-pad')
  assert.equal(formatCrash('eslint'), 'GATES eslint falhou ao executar')
})

test('código de saída: 0, 1 e 2', () => {
  assert.equal(exitCodeFor({ violations: 0, crashes: 0 }), 0)
  assert.equal(exitCodeFor({ violations: 4, crashes: 0 }), 1)
  assert.equal(exitCodeFor({ violations: 0, crashes: 1 }), 2)
  assert.equal(exitCodeFor({ violations: 4, crashes: 2 }), 2)
})

test('cabeçalho usa singular e plural', () => {
  assert.equal(headerLabel(0), 'ok')
  assert.equal(headerLabel(1), '1 violação')
  assert.equal(headerLabel(3), '3 violações')
  assert.equal(headerLine(['G2', 'G5'], 'lint api', 3), '[G2 G5] lint api ... 3 violações')
  assert.equal(headerLine(['G1'], 'tipos api', 0), '[G1] tipos api ... ok')
  assert.equal(headerLine(['G2', 'G5'], 'lint web', 0, true), '[G2 G5] lint web ... falhou')
})

test('saída de cada passo é cortada em 20 linhas', () => {
  const muitas = Array.from({ length: 25 }, (_, i) => `linha ${i}`)
  const cortado = limitLines(muitas)
  assert.equal(cortado.length, 21)
  assert.match(cortado[20], /5 linha/)
  assert.deepEqual(limitLines(muitas.slice(0, 20)), muitas.slice(0, 20))
})

test('falha da ferramenta: binário ausente, código inesperado e saída ilegível', () => {
  const parsedOk = { violations: [{ ruleId: 'G2', file: 'a' }], details: [], crashed: false }
  const base = { okExitCodes: [0, 1], mustFind: true }
  assert.equal(decideStep({ ...base, spawnError: new Error('ENOENT'), exitCode: null, parsed: parsedOk }).crashed, true)
  assert.equal(decideStep({ ...base, exitCode: 2, parsed: parsedOk }).crashed, true)
  assert.equal(decideStep({ ...base, exitCode: 1, parsed: { violations: [], details: [], crashed: true, reason: 'x' } }).crashed, true)
  assert.equal(decideStep({ ...base, exitCode: 1, parsed: { violations: [], details: [], crashed: false } }).crashed, true)
})

test('código não zero com achados legíveis não é falha da ferramenta', () => {
  const parsed = { violations: [{ ruleId: 'G2', file: 'a' }], details: ['x'], crashed: false }
  const r = decideStep({ exitCode: 1, parsed, okExitCodes: [0, 1], mustFind: true })
  assert.equal(r.crashed, false)
  assert.equal(r.violations.length, 1)
  const limpo = decideStep({ exitCode: 0, parsed: { violations: [], details: [], crashed: false }, okExitCodes: [0, 1], mustFind: true })
  assert.equal(limpo.crashed, false)
})
