/**
 * Regras de arquitetura do front (G8, G9).
 * Roda com a raiz do repositório como diretório de trabalho:
 *   depcruise -c web/.dependency-cruiser.cjs -T json web/src
 * O ID da regra é o primeiro token do nome (G8-..., G9-...).
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'G8-front-sem-api',
      comment: 'Nada em web/src resolve para dentro de api/, nem import só de tipo.',
      severity: 'error',
      from: { path: '^web/src/' },
      to: { path: '^api/' },
    },
    {
      name: 'G9-sem-ciclo',
      comment: 'Nenhum ciclo de importação, nem só de tipos.',
      severity: 'error',
      from: { path: '^web/src/' },
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Arestas só de tipo (import type, export type ... from) contam.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'web/tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
}
