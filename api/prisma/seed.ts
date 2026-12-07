import { PrismaClient, Role, TicketCategory, TicketPriority, TicketStatus, TriageStatus } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

type AccountKey = 'admin' | 'agent' | 'customer'

interface SeedAccount {
  key: AccountKey
  email: string
  password: string
  name: string
  role: Role
}

interface SampleTicket {
  title: string
  description: string
  status?: TicketStatus
  category?: TicketCategory
  priority?: TicketPriority
  triageStatus?: TriageStatus
  assignee?: AccountKey
  replies: { author: AccountKey; body: string }[]
}

// Contas congeladas: e-mails, senhas, nomes e papéis fazem parte do contrato do projeto.
const SEED_ACCOUNTS: SeedAccount[] = [
  { key: 'admin', email: 'admin@balcao.dev', password: 'Admin@123', name: 'Admin', role: 'admin' },
  { key: 'agent', email: 'agente@balcao.dev', password: 'Agente@123', name: 'Ana Atendente', role: 'agent' },
  { key: 'customer', email: 'cliente@balcao.dev', password: 'Cliente@123', name: 'Carlos Cliente', role: 'customer' },
]

const SAMPLE_TICKETS: SampleTicket[] = [
  {
    title: 'Não consigo emitir a segunda via do boleto',
    description: 'Quando clico em segunda via aparece uma tela em branco. Preciso pagar até sexta.',
    replies: [],
  },
  {
    title: 'Erro ao salvar o perfil',
    description: 'Ao alterar o telefone no perfil aparece a mensagem "erro inesperado".',
    status: 'in_progress',
    category: 'technical',
    priority: 'medium',
    triageStatus: 'done',
    assignee: 'agent',
    replies: [{ author: 'agent', body: 'Oi, Carlos! Já estamos olhando o problema.' }],
  },
  {
    title: 'Dúvida sobre troca de senha',
    description: 'Qual o tamanho mínimo de senha que o sistema aceita?',
    status: 'resolved',
    category: 'account',
    priority: 'low',
    triageStatus: 'done',
    assignee: 'agent',
    replies: [
      { author: 'agent', body: 'A senha precisa ter pelo menos 8 caracteres.' },
      { author: 'customer', body: 'Obrigado!' },
    ],
  },
]

type AccountIds = Record<AccountKey, string>

async function upsertAccounts(db: PrismaClient): Promise<AccountIds> {
  const ids = {} as AccountIds
  for (const account of SEED_ACCOUNTS) {
    const passwordHash = await bcrypt.hash(account.password, 10)
    const user = await db.user.upsert({
      where: { email: account.email },
      create: { name: account.name, email: account.email, passwordHash, role: account.role },
      update: { name: account.name, passwordHash, role: account.role },
    })
    ids[account.key] = user.id
  }
  return ids
}

async function createSampleTicket(db: PrismaClient, sample: SampleTicket, ids: AccountIds) {
  await db.ticket.create({
    data: {
      title: sample.title,
      description: sample.description,
      status: sample.status,
      category: sample.category,
      priority: sample.priority,
      triageStatus: sample.triageStatus,
      customerId: ids.customer,
      assigneeId: sample.assignee ? ids[sample.assignee] : undefined,
      replies: {
        create: sample.replies.map((reply) => ({ authorId: ids[reply.author], body: reply.body })),
      },
    },
  })
}

async function main() {
  const ids = await upsertAccounts(prisma)

  for (const sample of SAMPLE_TICKETS) {
    await createSampleTicket(prisma, sample, ids)
  }

  console.log(`seed ok: ${SEED_ACCOUNTS.map((account) => account.email).join(', ')}`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
