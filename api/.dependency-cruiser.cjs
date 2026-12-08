/**
 * Regras de arquitetura da API (G4, G6, G7, G9).
 * Roda com a raiz do repositório como diretório de trabalho:
 *   depcruise -c api/.dependency-cruiser.cjs -T json api/src
 * O ID da regra é o primeiro token do nome (G4-..., G6-...). Regras novas que
 * seguem o padrão (R1-...) entram no relatório sem mudar o agregador.
 */
const PRISMA = '(^|/)node_modules/(@prisma/client|\\.prisma/client)(/|$)'
const EXPRESS = '(^|/)node_modules/(express|multer|@types/express|@types/multer)(/|$)'
const OPENAI = '(^|/)node_modules/openai(/|$)'

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'G4-http-sem-banco',
      comment: 'Rotas e middlewares (src/http) não falam com o banco: nem Prisma, nem repositórios.',
      severity: 'error',
      from: { path: '^api/src/http/' },
      to: { path: [PRISMA, '^api/src/repositories/'] },
    },
    {
      name: 'G6-servico-sem-http',
      comment: 'Serviços não importam Express, multer nem módulos de src/http, nem como tipo.',
      severity: 'error',
      from: { path: '^api/src/services/' },
      to: { path: [EXPRESS, '^api/src/http/'] },
    },
    {
      name: 'G7-openai-so-em-integrations',
      comment: 'O pacote openai só pode ser importado de src/integrations.',
      severity: 'error',
      from: { path: '^api/src/', pathNot: '^api/src/integrations/' },
      to: { path: OPENAI },
    },
    {
      name: 'G9-sem-ciclo',
      comment: 'Nenhum ciclo de importação, nem só de tipos.',
      severity: 'error',
      from: { path: '^api/src/' },
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Arestas só de tipo (import type, export type ... from) contam.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'api/tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
}
