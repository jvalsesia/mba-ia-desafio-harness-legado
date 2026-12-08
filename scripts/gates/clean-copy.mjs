#!/usr/bin/env node
// Monta a "clean-copy" do contrato de gates: uma cópia do repositório, com as
// dependências instaladas, em que ./scripts/gates.sh não acha nenhuma violação
// de G1 a G10. O código legado de api/src e web/src só passa nos gates depois
// do F08/F09, então a cópia leva um código mínimo que respeita todas as regras
// (um usuário legítimo de express, multer, openai e @prisma/client, o tipo
// Ticket em api/src/domain/ticket.ts, as entradas do knip e um teste unitário).
// As configs das ferramentas e o próprio executor dos gates vêm do repositório.
//
// Uso: node scripts/gates/clean-copy.mjs <pasta-de-destino>
// A pasta de destino não pode existir. Cada item do contrato que pede a
// clean-copy deve rodar numa cópia nova, para que os arquivos plantados não vazem.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Dependências que o código mínimo da cópia usa. O resto sai dos manifestos,
// senão o knip as reportaria como G10.
const DEPENDENCIAS_API = ['@prisma/client', 'express', 'multer', 'openai']
const DEV_DEPENDENCIAS_API = [
  '@eslint/js',
  '@types/express',
  '@types/multer',
  '@types/node',
  'dependency-cruiser',
  'eslint',
  'globals',
  'knip',
  'prisma',
  'tsx',
  'typescript',
  'typescript-eslint',
  'vitest',
]
const DEPENDENCIAS_WEB = ['react', 'react-dom']
const DEV_DEPENDENCIAS_WEB = [
  '@eslint/js',
  '@types/react',
  '@types/react-dom',
  '@vitejs/plugin-react',
  'dependency-cruiser',
  'eslint',
  'globals',
  'knip',
  'typescript',
  'typescript-eslint',
  'vite',
]

const ARQUIVOS = {
  'api/src/config/env.ts': `export const porta = Number(process.env.PORT ?? 4000)
`,
  'api/src/domain/ticket.ts': `export type Ticket = {
  id: string
  titulo: string
}

export function resumo(ticket: Ticket): string {
  return \`#\${ticket.id} \${ticket.titulo}\`
}
`,
  'api/src/domain/ticket.test.ts': `import { describe, expect, it } from 'vitest'
import { resumo } from './ticket'

describe('ticket', () => {
  it('resume o chamado', () => {
    expect(resumo({ id: '1', titulo: 'Boleto' })).toBe('#1 Boleto')
  })
})
`,
  'api/src/integrations/ai-client.ts': `import OpenAI from 'openai'

export function criarClienteIa(): OpenAI {
  return new OpenAI({ apiKey: 'chave-de-teste' })
}
`,
  'api/src/repositories/prisma.ts': `import { PrismaClient } from '@prisma/client'

export const prisma = new PrismaClient()
`,
  'api/src/repositories/ticket-repository.ts': `import type { Ticket } from '../domain/ticket'
import { prisma } from './prisma'

export async function contar(): Promise<number> {
  return prisma.ticket.count()
}

export function vazio(): Ticket[] {
  return []
}
`,
  'api/src/services/ticket-service.ts': `import { resumo } from '../domain/ticket'
import { contar, vazio } from '../repositories/ticket-repository'

export async function total(): Promise<number> {
  return contar()
}

export function titulos(): string[] {
  return vazio().map(resumo)
}
`,
  'api/src/http/app.ts': `import express from 'express'
import multer from 'multer'
import { titulos, total } from '../services/ticket-service'

export function criarApp() {
  const app = express()
  const upload = multer({ dest: 'uploads' })
  app.get('/saude', async (req, res) => {
    res.json({ filtro: req.query.q, total: await total(), titulos: titulos() })
  })
  app.post('/anexos', upload.single('arquivo'), (req, res) => {
    res.status(201).json({ nome: req.file?.originalname })
  })
  return app
}
`,
  'api/src/jobs/triage-worker.ts': `import { criarClienteIa } from '../integrations/ai-client'

export const cliente = criarClienteIa()
`,
  'api/src/main.ts': `import { porta } from './config/env'
import { criarApp } from './http/app'

criarApp().listen(porta)
`,
  'api/prisma/seed.ts': `import { prisma } from '../src/repositories/prisma'

prisma.$disconnect()
`,
  'web/src/App.tsx': `export function App() {
  return <h1>Balcão</h1>
}
`,
  'web/src/main.tsx': `import { createRoot } from 'react-dom/client'
import { App } from './App'

createRoot(document.getElementById('root')!).render(<App />)
`,
}

function copiar(origem, destino, ignorar) {
  fs.cpSync(path.join(raiz, origem), path.join(destino, origem), {
    recursive: true,
    filter: (arquivo) => !ignorar.includes(path.relative(path.join(raiz, origem), arquivo)),
  })
}

function reescreverManifesto(destino, pacote, dependencias, devDependencias) {
  const arquivo = path.join(destino, pacote, 'package.json')
  const manifesto = JSON.parse(fs.readFileSync(arquivo, 'utf8'))
  const manter = (atuais, lista) =>
    Object.fromEntries(Object.entries(atuais).filter(([nome]) => lista.includes(nome)))
  manifesto.dependencies = manter(manifesto.dependencies, dependencias)
  manifesto.devDependencies = manter(manifesto.devDependencies, devDependencias)
  fs.writeFileSync(arquivo, `${JSON.stringify(manifesto, null, 2)}\n`)
}

function ligarNodeModules(destino, pacote) {
  // Hard links: a cópia não duplica centenas de MB e a pasta original fica intacta.
  const origem = path.join(raiz, pacote, 'node_modules')
  const alvo = path.join(destino, pacote, 'node_modules')
  let resultado = spawnSync('cp', ['-al', origem, alvo], { stdio: 'inherit' })
  if (resultado.status !== 0) {
    fs.rmSync(alvo, { recursive: true, force: true })
    resultado = spawnSync('cp', ['-a', origem, alvo], { stdio: 'inherit' })
  }
  if (resultado.status !== 0) throw new Error(`falha ao copiar ${pacote}/node_modules`)
}

function main() {
  const argumento = process.argv[2]
  if (!argumento) {
    console.error('uso: node scripts/gates/clean-copy.mjs <pasta-de-destino>')
    process.exit(2)
  }
  const destino = path.resolve(argumento)
  if (fs.existsSync(destino)) {
    console.error(`a pasta ${destino} já existe`)
    process.exit(2)
  }
  fs.mkdirSync(destino, { recursive: true })

  copiar('scripts', destino, [])
  copiar('api', destino, ['node_modules', 'src', 'test', 'prisma/migrations', '.env'])
  copiar('web', destino, ['node_modules', 'src'])

  for (const [relativo, conteudo] of Object.entries(ARQUIVOS)) {
    const arquivo = path.join(destino, relativo)
    fs.mkdirSync(path.dirname(arquivo), { recursive: true })
    fs.writeFileSync(arquivo, conteudo)
  }

  reescreverManifesto(destino, 'api', DEPENDENCIAS_API, DEV_DEPENDENCIAS_API)
  reescreverManifesto(destino, 'web', DEPENDENCIAS_WEB, DEV_DEPENDENCIAS_WEB)
  ligarNodeModules(destino, 'api')
  ligarNodeModules(destino, 'web')

  console.log(destino)
}

main()
