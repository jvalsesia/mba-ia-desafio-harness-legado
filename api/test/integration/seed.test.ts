import { spawn } from 'node:child_process'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanDatabase, prisma } from './helpers'

const API_DIR = path.resolve(__dirname, '../../')
const PREFIX = 'seed ok: admin@balcao.dev, agente@balcao.dev, cliente@balcao.dev'
const TITLES = ['Não consigo emitir a segunda via do boleto', 'Erro ao salvar o perfil', 'Dúvida sobre troca de senha']
const ACCOUNTS = [
  { email: 'admin@balcao.dev', password: 'Admin@123', name: 'Admin', role: 'admin' },
  { email: 'agente@balcao.dev', password: 'Agente@123', name: 'Ana Atendente', role: 'agent' },
  { email: 'cliente@balcao.dev', password: 'Cliente@123', name: 'Carlos Cliente', role: 'customer' },
] as const

interface SeedResult {
  code: number | null
  stdout: string
  stderr: string
}

function runSeed(databaseUrl = process.env.DATABASE_URL ?? ''): Promise<SeedResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['tsx', 'prisma/seed.ts'], {
      cwd: API_DIR,
      env: { ...process.env, DATABASE_URL: databaseUrl },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

async function seedCustomer() {
  return prisma.user.findUniqueOrThrow({ where: { email: 'cliente@balcao.dev' } })
}

async function sampleTickets() {
  const customer = await seedCustomer()
  return prisma.ticket.findMany({
    where: { customerId: customer.id, title: { in: TITLES } },
    include: { replies: { orderBy: { createdAt: 'asc' }, include: { author: true } }, assignee: true },
  })
}

describe('seed idempotente', { timeout: 60_000 }, () => {
  beforeEach(async () => {
    await cleanDatabase()
  })

  afterAll(async () => {
    await cleanDatabase()
    await prisma.$disconnect()
  })

  it('primeira execução cria as contas e os chamados de exemplo', async () => {
    const result = await runSeed()
    expect(result.code).toBe(0)
    expect(result.stdout.trim().split('\n')).toEqual([`${PREFIX} (3 chamados de exemplo criados)`])

    const users = await prisma.user.findMany()
    expect(users).toHaveLength(3)
    for (const account of ACCOUNTS) {
      const user = users.find((u) => u.email === account.email)
      expect(user?.name).toBe(account.name)
      expect(user?.role).toBe(account.role)
      expect(await bcrypt.compare(account.password, user!.passwordHash)).toBe(true)
    }

    const tickets = await sampleTickets()
    expect(tickets).toHaveLength(3)

    const boleto = tickets.find((t) => t.title === TITLES[0])!
    expect(boleto.status).toBe('open')
    expect(boleto.triageStatus).toBe('pending')
    expect(boleto.category).toBeNull()
    expect(boleto.priority).toBeNull()
    expect(boleto.assigneeId).toBeNull()
    expect(boleto.replies).toHaveLength(0)

    const perfil = tickets.find((t) => t.title === TITLES[1])!
    expect(perfil).toMatchObject({ status: 'in_progress', category: 'technical', priority: 'medium', triageStatus: 'done' })
    expect(perfil.assignee?.email).toBe('agente@balcao.dev')
    expect(perfil.replies.map((r) => r.author.email)).toEqual(['agente@balcao.dev'])

    const senha = tickets.find((t) => t.title === TITLES[2])!
    expect(senha).toMatchObject({ status: 'resolved', category: 'account', priority: 'low', triageStatus: 'done' })
    expect(senha.assignee?.email).toBe('agente@balcao.dev')
    expect(senha.replies.map((r) => r.author.email)).toEqual(['agente@balcao.dev', 'cliente@balcao.dev'])
  })

  it('três execuções seguidas saem com 0 e não duplicam', async () => {
    const first = await runSeed()
    const repliesAfterFirst = await prisma.reply.count()
    const second = await runSeed()
    const third = await runSeed()

    expect([first.code, second.code, third.code]).toEqual([0, 0, 0])
    expect(second.stdout.trim()).toBe(`${PREFIX} (chamados de exemplo já existiam)`)
    expect(third.stdout.trim()).toBe(`${PREFIX} (chamados de exemplo já existiam)`)

    for (const account of ACCOUNTS) {
      expect(await prisma.user.count({ where: { email: account.email } })).toBe(1)
    }
    const customer = await seedCustomer()
    for (const title of TITLES) {
      expect(await prisma.ticket.count({ where: { customerId: customer.id, title } })).toBe(1)
    }
    expect(await prisma.reply.count()).toBe(repliesAfterFirst)
  })

  it('restaura senha, nome e papel alterados', async () => {
    await runSeed()
    const before = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@balcao.dev' } })
    await prisma.user.update({
      where: { id: before.id },
      data: { name: 'Outro', role: 'customer', passwordHash: await bcrypt.hash('Trocada@123', 10) },
    })

    const result = await runSeed()
    expect(result.code).toBe(0)

    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@balcao.dev' } })
    expect(admin.id).toBe(before.id)
    expect(admin.name).toBe('Admin')
    expect(admin.role).toBe('admin')
    expect(await bcrypt.compare('Admin@123', admin.passwordHash)).toBe(true)
  })

  it('recria só o chamado de exemplo que falta', async () => {
    await runSeed()
    const before = await sampleTickets()
    const missing = before.find((t) => t.title === TITLES[1])!
    const keptIds = before.filter((t) => t.id !== missing.id).map((t) => t.id)
    await prisma.reply.deleteMany({ where: { ticketId: missing.id } })
    await prisma.ticket.delete({ where: { id: missing.id } })

    const result = await runSeed()
    expect(result.code).toBe(0)
    expect(result.stdout.trim()).toBe(`${PREFIX} (1 chamado de exemplo criado)`)

    const after = await sampleTickets()
    expect(after).toHaveLength(3)
    const recreated = after.find((t) => t.title === TITLES[1])!
    expect(recreated.replies.map((r) => r.author.email)).toEqual(['agente@balcao.dev'])
    expect(after.filter((t) => t.title !== TITLES[1]).map((t) => t.id).sort()).toEqual(keptIds.sort())
  })

  it('chamado de outro cliente com o mesmo título não conta', async () => {
    const other = await prisma.user.create({
      data: { name: 'Outro Cliente', email: 'outro@teste.dev', passwordHash: 'hash', role: 'customer' },
    })
    const foreign = await prisma.ticket.create({
      data: { title: TITLES[1], description: 'de outro cliente', customerId: other.id },
    })

    const result = await runSeed()
    expect(result.code).toBe(0)
    expect(result.stdout.trim()).toBe(`${PREFIX} (3 chamados de exemplo criados)`)

    const customer = await seedCustomer()
    expect(await prisma.ticket.count({ where: { customerId: customer.id, title: TITLES[1] } })).toBe(1)
    const foreignAfter = await prisma.ticket.findUniqueOrThrow({ where: { id: foreign.id } })
    expect(foreignAfter).toEqual(foreign)
  })

  it('preserva usuários e chamados criados fora da seed', async () => {
    await runSeed()
    const customer = await seedCustomer()
    const survivor = await prisma.user.create({
      data: { name: 'Sobrevivente', email: 'sobrevivente@teste.dev', passwordHash: 'hash', role: 'customer' },
    })
    const survivorTicket = await prisma.ticket.create({
      data: { title: 'Chamado do sobrevivente', description: 'não pode sumir', customerId: survivor.id },
    })
    const extraTicket = await prisma.ticket.create({
      data: { title: 'Chamado extra do cliente', description: 'também não', customerId: customer.id },
    })

    const result = await runSeed()
    expect(result.code).toBe(0)

    expect(await prisma.user.findUniqueOrThrow({ where: { id: survivor.id } })).toEqual(survivor)
    expect(await prisma.ticket.findUniqueOrThrow({ where: { id: survivorTicket.id } })).toEqual(survivorTicket)
    expect(await prisma.ticket.findUniqueOrThrow({ where: { id: extraTicket.id } })).toEqual(extraTicket)
    expect(await prisma.user.count()).toBe(4)
  })

  it('banco com dados da seed antiga não duplica', async () => {
    const hash = (password: string) => bcrypt.hash(password, 10)
    await prisma.user.create({
      data: { name: 'Admin', email: 'admin@balcao.dev', passwordHash: await hash('Admin@123'), role: 'admin' },
    })
    const agent = await prisma.user.create({
      data: { name: 'Ana Atendente', email: 'agente@balcao.dev', passwordHash: await hash('Agente@123'), role: 'agent' },
    })
    const customer = await prisma.user.create({
      data: { name: 'Carlos Cliente', email: 'cliente@balcao.dev', passwordHash: await hash('Cliente@123'), role: 'customer' },
    })
    await prisma.ticket.create({
      data: {
        title: TITLES[0],
        description: 'Quando clico em segunda via aparece uma tela em branco. Preciso pagar até sexta.',
        customerId: customer.id,
      },
    })
    await prisma.ticket.create({
      data: {
        title: TITLES[1],
        description: 'Ao alterar o telefone no perfil aparece a mensagem "erro inesperado".',
        status: 'in_progress',
        category: 'technical',
        priority: 'medium',
        triageStatus: 'done',
        customerId: customer.id,
        assigneeId: agent.id,
        replies: { create: [{ authorId: agent.id, body: 'Oi, Carlos! Já estamos olhando o problema.' }] },
      },
    })
    await prisma.ticket.create({
      data: {
        title: TITLES[2],
        description: 'Qual o tamanho mínimo de senha que o sistema aceita?',
        status: 'resolved',
        category: 'account',
        priority: 'low',
        triageStatus: 'done',
        customerId: customer.id,
        assigneeId: agent.id,
        replies: {
          create: [
            { authorId: agent.id, body: 'A senha precisa ter pelo menos 8 caracteres.' },
            { authorId: customer.id, body: 'Obrigado!' },
          ],
        },
      },
    })

    const result = await runSeed()
    expect(result.code).toBe(0)
    expect(result.stdout.trim()).toBe(`${PREFIX} (chamados de exemplo já existiam)`)
    expect(await prisma.user.count()).toBe(3)
    expect(await prisma.ticket.count()).toBe(3)
    expect(await prisma.reply.count()).toBe(3)
  })

  it('banco inacessível sai com código 1', async () => {
    const result = await runSeed('postgresql://balcao:balcao@localhost:59999/balcao_x')
    expect(result.code).toBe(1)
    expect(result.stderr).toMatch(/Can't reach database server/)
    expect(result.stdout).not.toContain('seed ok')
  })
})
