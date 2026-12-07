// Ponto de entrada para `node --test scripts/`.
// Em Node 22-24, o runner trata o argumento "scripts/" como um arquivo (não varre a pasta)
// e resolve este index.js; ele carrega a suíte de testes dos scripts do harness.
// Em versões que varrem a pasta, este arquivo não casa com o padrão de testes e é ignorado.
import('./lib/identity.test.mjs');
