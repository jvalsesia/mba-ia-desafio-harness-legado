// Funções puras que transformam a saída de cada ferramenta em violações.
//
// Violação: { ruleId, file, dependency? }
//   ruleId     G1..G10 (ou qualquer G<n>/R<n> vindo do nome da regra ou da mensagem)
//   file       caminho relativo à raiz do repositório, com barras normais
//   dependency só para dependência sem uso (G10): o arquivo é o package.json
//
// Cada parser devolve { violations, details, crashed, reason }:
//   details  linhas legíveis para o cabeçalho de cada passo
//   crashed  true quando a saída não está no formato esperado (a ferramenta
//            não conseguiu julgar o código)

const ID_INICIAL = /^([GR]\d+)(?![0-9A-Za-z_])/

/** Remove prefixo de raiz, troca barra invertida e normaliza. `base` é a pasta
 * do pacote quando a ferramenta imprime caminhos relativos a ele. */
export function normalizePath(caminho, { root = '', base = '' } = {}) {
  let p = String(caminho).replace(/\\/g, '/')
  const raiz = String(root).replace(/\\/g, '/').replace(/\/+$/, '')
  const absoluto = /^([A-Za-z]:)?\//.test(p)
  if (absoluto) {
    if (raiz && (p === raiz || p.startsWith(raiz + '/'))) p = p.slice(raiz.length + 1)
    return p
  }
  if (base) p = `${base.replace(/\\/g, '/').replace(/\/+$/, '')}/${p}`
  p = p.replace(/^(\.\/)+/, '')
  const partes = []
  for (const parte of p.split('/')) {
    if (parte === '' || parte === '.') continue
    if (parte === '..' && partes.length > 0 && partes[partes.length - 1] !== '..') partes.pop()
    else partes.push(parte)
  }
  return partes.join('/')
}

/** O ID é o primeiro token do texto: `G4-http-sem-banco` -> G4, `G5: ...` -> G5. */
export function ruleIdFrom(texto) {
  const m = ID_INICIAL.exec(String(texto ?? '').trim())
  return m ? m[1] : null
}

function extractJson(texto) {
  const t = String(texto ?? '')
  const ini = t.indexOf('{') < 0 ? t.indexOf('[') : t.indexOf('[') < 0 ? t.indexOf('{') : Math.min(t.indexOf('{'), t.indexOf('['))
  if (ini < 0) return undefined
  const fim = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'))
  if (fim < ini) return undefined
  try {
    return JSON.parse(t.slice(ini, fim + 1))
  } catch {
    return undefined
  }
}

const falha = (reason) => ({ violations: [], details: [], crashed: true, reason })
const ok = (violations, details = []) => ({ violations, details, crashed: false })

/** tsc: linhas `<caminho>(<linha>,<coluna>): error TS...`. Erro sem caminho é falha da ferramenta. */
export function parseTsc(saida, opcoes = {}) {
  const violations = []
  const details = []
  for (const linha of String(saida ?? '').split(/\r?\n/)) {
    if (linha.trim() === '') continue
    const comArquivo = /^(.+?)\((\d+),(\d+)\): error TS\d+:/.exec(linha)
    if (comArquivo) {
      violations.push({ ruleId: 'G1', file: normalizePath(comArquivo[1], opcoes) })
      details.push(linha.replace(comArquivo[1], normalizePath(comArquivo[1], opcoes)))
    } else if (/(^|\s)error TS\d+:/.test(linha)) {
      return falha('erro do tsc sem arquivo')
    } else if (/^\s/.test(linha)) {
      details.push(linha)
    }
  }
  return ok(violations, details)
}

/** ESLint `-f json`: avisos contam. O ID vem do início da mensagem, senão G2. */
export function parseEslint(saida, opcoes = {}) {
  const dados = extractJson(saida)
  if (!Array.isArray(dados)) return falha('saída do eslint não é JSON esperado')
  const violations = []
  const details = []
  for (const arquivo of dados) {
    if (typeof arquivo?.filePath !== 'string' || !Array.isArray(arquivo.messages)) {
      return falha('saída do eslint fora do formato')
    }
    const file = normalizePath(arquivo.filePath, opcoes)
    for (const m of arquivo.messages) {
      violations.push({ ruleId: ruleIdFrom(m.message) ?? 'G2', file })
      const regra = m.ruleId ? ` (${m.ruleId})` : ''
      details.push(`${file}:${m.line ?? 0}:${m.column ?? 0} ${m.message}${regra}`)
    }
  }
  return ok(violations, details)
}

/** Vitest `--reporter=json`: cada arquivo de teste com status failed vira G3. */
export function parseVitest(saida, opcoes = {}) {
  const dados = extractJson(saida)
  if (!dados || !Array.isArray(dados.testResults)) return falha('saída do vitest não é JSON esperado')
  const violations = []
  const details = []
  for (const arquivo of dados.testResults) {
    if (arquivo?.status !== 'failed') continue
    const file = normalizePath(arquivo.name, opcoes)
    violations.push({ ruleId: 'G3', file })
    const quebrados = (arquivo.assertionResults ?? []).filter((a) => a.status === 'failed')
    if (quebrados.length === 0) details.push(`${file}: ${arquivo.message || 'o arquivo de teste falhou'}`.split('\n')[0])
    for (const q of quebrados) {
      details.push(`${file}: ${q.fullName ?? q.title}`)
      for (const msg of q.failureMessages ?? []) details.push(`  ${String(msg).split('\n')[0]}`)
    }
  }
  if (violations.length === 0 && dados.success === false) {
    return falha('vitest falhou sem arquivo de teste com falha')
  }
  return ok(violations, details)
}

/** dependency-cruiser `-T json`: o ID é o início do nome da regra. Ciclo gera uma violação por módulo. */
export function parseDepcruise(saida, opcoes = {}) {
  const dados = extractJson(saida)
  if (!dados || !Array.isArray(dados.summary?.violations)) {
    return falha('saída do dependency-cruiser não é JSON esperado')
  }
  const violations = []
  const details = []
  for (const v of dados.summary.violations) {
    if (v?.rule?.severity === 'ignore') continue
    const nome = v?.rule?.name
    const ruleId = ruleIdFrom(nome)
    if (!ruleId) return falha(`regra do dependency-cruiser sem ID: ${nome}`)
    const from = normalizePath(v.from, opcoes)
    if (Array.isArray(v.cycle) && v.cycle.length > 0) {
      const membros = new Set([from, ...v.cycle.map((c) => normalizePath(c.name ?? c, opcoes))])
      for (const membro of membros) violations.push({ ruleId, file: membro })
      details.push(`${nome}: ${[...membros].join(' > ')}`)
    } else {
      violations.push({ ruleId, file: from })
      details.push(`${nome}: ${from} -> ${normalizePath(v.to ?? '', opcoes)}`)
    }
  }
  return ok(violations, details)
}

/** knip `--reporter json`, rodado de dentro do pacote (`base` é a pasta do pacote). Tudo vira G10. */
export function parseKnip(saida, opcoes = {}) {
  const dados = extractJson(saida)
  if (!dados || typeof dados !== 'object') return falha('saída do knip não é JSON esperado')
  const issues = Array.isArray(dados.issues) ? dados.issues : []
  if (!Array.isArray(dados.issues) && !Array.isArray(dados.files)) return falha('saída do knip fora do formato')
  const violations = []
  const details = []
  const nome = (x) => (typeof x === 'string' ? x : x?.name)
  // formatos antigos traziam `files` solto na raiz
  for (const f of Array.isArray(dados.files) ? dados.files : []) {
    const file = normalizePath(nome(f), opcoes)
    violations.push({ ruleId: 'G10', file })
    details.push(`${file}: arquivo sem uso`)
  }
  for (const issue of issues) {
    const file = normalizePath(issue.file, opcoes)
    for (const f of issue.files ?? []) {
      const arquivo = normalizePath(nome(f), opcoes)
      violations.push({ ruleId: 'G10', file: arquivo })
      details.push(`${arquivo}: arquivo sem uso`)
    }
    const porTipo = [
      ['exports', 'export sem uso'],
      ['types', 'tipo sem uso'],
      ['enumMembers', 'membro de enum sem uso'],
    ]
    for (const [chave, rotulo] of porTipo) {
      for (const item of issue[chave] ?? []) {
        violations.push({ ruleId: 'G10', file })
        details.push(`${file}: ${rotulo} ${nome(item)}`)
      }
    }
    for (const [chave, rotulo] of [
      ['dependencies', 'dependência sem uso'],
      ['devDependencies', 'devDependency sem uso'],
    ]) {
      for (const item of issue[chave] ?? []) {
        violations.push({ ruleId: 'G10', file, dependency: nome(item) })
        details.push(`${file}: ${rotulo} ${nome(item)}`)
      }
    }
  }
  return ok(violations, details)
}
