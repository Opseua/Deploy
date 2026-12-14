// src\_functions\src\resources\@modules.js

// MANTER ANTES DO IMPORT!!!
globalThis['config'] = process.env;
globalThis['_new_Error'] = new Error();

// IMPORTAR TUDO (NÃO colocar variáveis no caminho porque dá erro na Cloudflare!!!)
try { await import('../../../Functions/resources/@imports.js'); } catch (catchErr) { throw catchErr; } await prepareAll();

// IMPORTAR SERVIDOR
await import('../scripts/Server/handle.js');


