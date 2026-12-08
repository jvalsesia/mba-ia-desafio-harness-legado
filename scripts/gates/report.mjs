#!/usr/bin/env node
// Agregador dos gates: roda as nove verificações em ordem, sem parar na primeira
// falha, imprime um cabeçalho por passo e a lista final `== violações ==`.
// Código de saída: 0 limpo, 1 com violações, 2 se alguma ferramenta não rodou.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseDepcruise, parseEslint, parseKnip, parseTsc, parseVitest } from './parsers.mjs'

export const MAX_LINHAS_SAIDA = 20

/** Rótulo do cabeçalho: `ok`, `1 violação`, `3 violações` ou `falhou`. */
export function headerLabel(contagem, falhou = false) {
  if (falhou) return 'falhou'
  if (contagem === 0) return 'ok'
  return contagem === 1 ? '1 violação' : `${contagem} violações`
}

export function headerLine(ids, rotulo, contagem, falhou = false) {
  return `[${ids.join(' ')}] ${rotulo} ... ${headerLabel(contagem, falhou)}`
}

/** `<ID> <arquivo>` ou `<ID> <manifesto> <dependência>`. */
export function formatViolation(v) {
  return v.dependency ? `${v.ruleId} ${v.file} ${v.dependency}` : `${v.ruleId} ${v.file}`
}

export function formatCrash(ferramenta) {
  return `GATES ${ferramenta} falhou ao executar`
}

/**
 * Junta as linhas de todos os passos: tira duplicatas (a primeira ocorrência
 * manda) e ordena por passo e depois por caminho.
 * Entrada: [{ step, file, line }]. Saída: lista de linhas.
 */
export function collapseAndSort(entradas) {
  const vistas = new Map()
  for (const e of entradas) if (!vistas.has(e.line)) vistas.set(e.line, e)
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  return [...vistas.values()]
    .sort((a, b) => a.step - b.step || cmp(a.file, b.file) || cmp(a.line, b.line))
    .map((e) => e.line)
}

/** 0 sem violação e sem falha, 1 com violação, 2 se alguma ferramenta falhou (vence o 1). */
export function exitCodeFor({ violations = 0, crashes = 0 }) {
  if (crashes > 0) return 2
  return violations > 0 ? 1 : 0
}

/** Primeiras `max` linhas, com aviso do que foi cortado. */
export function limitLines(linhas, max = MAX_LINHAS_SAIDA) {
  if (linhas.length <= max) return linhas
  return [...linhas.slice(0, max), `... mais ${linhas.length - max} linha(s) não mostradas`]
}

/**
 * Resultado de um passo a partir do que a ferramenta devolveu.
 * Falha da ferramenta: binário ausente, código de saída fora do esperado, ou
 * saída que o parser não reconhece. Código não zero com achados não é falha.
 */
export function decideStep({ spawnError, exitCode, parsed, okExitCodes, mustFind = false }) {
  if (spawnError) return { crashed: true, reason: String(spawnError) }
  if (!okExitCodes.includes(exitCode)) return { crashed: true, reason: `código de saída ${exitCode}` }
  if (parsed.crashed) return { crashed: true, reason: parsed.reason }
  if (exitCode !== 0 && parsed.violations.length === 0 && mustFind) {
    return { crashed: true, reason: 'saída sem achados apesar do código de saída' }
  }
  return { crashed: false, violations: parsed.violations, details: parsed.details }
}

// ---------------------------------------------------------------------------
// Execução

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const bin = (pacote, nome) => path.join(pacote, 'node_modules', '.bin', nome)

/** Os nove passos, na ordem fixa do contrato. */
export function buildSteps(root = ROOT) {
  const tmp = { dir: undefined }
  const arquivoVitest = () => {
    tmp.dir ??= mkdtempSync(path.join(tmpdir(), 'gates-'))
    return path.join(tmp.dir, 'vitest.json')
  }
  const tsc = (pacote, rotulo) => ({
    ids: ['G1'],
    label: `tipos ${rotulo}`,
    tool: 'tsc',
    cwd: root,
    command: [bin(pacote, 'tsc'), '--noEmit', '--pretty', 'false', '-p', pacote],
    okExitCodes: [0, 1, 2],
    mustFind: true,
    parse: ({ stdout }) => parseTsc(stdout, { root }),
  })
  const eslint = (pacote, rotulo) => ({
    ids: ['G2', 'G5'],
    label: `lint ${rotulo}`,
    tool: 'eslint',
    cwd: path.join(root, pacote),
    command: [path.join('node_modules', '.bin', 'eslint'), '-f', 'json', '--max-warnings', '0', 'src'],
    okExitCodes: [0, 1],
    mustFind: true,
    parse: ({ stdout }) => parseEslint(stdout, { root }),
  })
  const depcruise = (pacote, ids, rotulo) => ({
    ids,
    label: `arquitetura ${rotulo}`,
    tool: 'depcruise',
    cwd: root,
    command: [bin(pacote, 'depcruise'), '-c', `${pacote}/.dependency-cruiser.cjs`, '-T', 'json', `${pacote}/src`],
    okExitCodes: Array.from({ length: 256 }, (_, i) => i),
    mustFind: true,
    parse: ({ stdout }) => parseDepcruise(stdout, { root }),
  })
  const knip = (pacote, rotulo) => ({
    ids: ['G10'],
    label: `código morto ${rotulo}`,
    tool: 'knip',
    cwd: path.join(root, pacote),
    command: [path.join('node_modules', '.bin', 'knip'), '--reporter', 'json'],
    okExitCodes: [0, 1],
    parse: ({ stdout }) => parseKnip(stdout, { root, base: pacote }),
  })
  const steps = [
    tsc('api', 'api'),
    tsc('web', 'web'),
    eslint('api', 'api'),
    eslint('web', 'web'),
    {
      ids: ['G3'],
      label: 'testes api',
      tool: 'vitest',
      cwd: path.join(root, 'api'),
      command: () => [path.join('node_modules', '.bin', 'vitest'), 'run', '--reporter=json', `--outputFile=${arquivoVitest()}`],
      okExitCodes: [0, 1],
      mustFind: true,
      parse: () => {
        const arquivo = arquivoVitest()
        if (!existsSync(arquivo)) return { violations: [], details: [], crashed: true, reason: 'vitest não gerou o relatório' }
        return parseVitest(readFileSync(arquivo, 'utf8'), { root })
      },
    },
    depcruise('api', ['G4', 'G6', 'G7', 'G9'], 'api'),
    depcruise('web', ['G8', 'G9'], 'web'),
    knip('api', 'api'),
    knip('web', 'web'),
  ]
  steps.cleanup = () => tmp.dir && rmSync(tmp.dir, { recursive: true, force: true })
  return steps
}

function runTool(step) {
  const command = typeof step.command === 'function' ? step.command() : step.command
  const [exe, ...args] = command
  const resultado = spawnSync(exe, args, {
    cwd: step.cwd,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    timeout: 15 * 60 * 1000,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return {
    spawnError: resultado.error ?? (resultado.signal ? `sinal ${resultado.signal}` : undefined),
    exitCode: resultado.status,
    stdout: resultado.stdout ?? '',
    stderr: resultado.stderr ?? '',
  }
}

export function main() {
  const steps = buildSteps(ROOT)
  const entradas = []
  let violacoes = 0
  let falhas = 0
  const imprimir = (linha) => process.stdout.write(`${linha}\n`)

  steps.forEach((step, indice) => {
    const execucao = runTool(step)
    const parsed = execucao.spawnError ? { violations: [], details: [], crashed: true } : step.parse(execucao)
    const decisao = decideStep({ ...execucao, parsed, okExitCodes: step.okExitCodes, mustFind: step.mustFind })

    if (decisao.crashed) {
      falhas += 1
      imprimir(headerLine(step.ids, step.label, 0, true))
      const motivo = [`motivo: ${decisao.reason}`, ...execucao.stderr.split(/\r?\n/).filter(Boolean)]
      for (const l of limitLines(motivo)) imprimir(`  ${l}`)
      const linha = formatCrash(step.tool)
      entradas.push({ step: indice, file: '', line: linha })
      return
    }

    const linhas = new Set(decisao.violations.map(formatViolation))
    violacoes += linhas.size
    imprimir(headerLine(step.ids, step.label, linhas.size))
    for (const l of limitLines(decisao.details)) imprimir(`  ${l}`)
    for (const v of decisao.violations) {
      entradas.push({ step: indice, file: v.file, line: formatViolation(v) })
    }
  })
  steps.cleanup()

  imprimir('')
  imprimir('== violações ==')
  for (const linha of collapseAndSort(entradas)) imprimir(linha)

  return exitCodeFor({ violations: violacoes, crashes: falhas })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
