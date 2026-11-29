// src\_functions\src\resources\@export.js

// MANTER ANTES DO IMPORT!!!
globalThis['envTemp'] = process.env;

// LIBS (NATIVAS)
import fs from 'fs'; globalThis['_fs'] = fs;

// CAPTURAR NOME DO PROJETO ATUAL (MANTER ANTES!!!)
globalThis['_new_Error'] = new Error();

// IMPORTAR TUDO (NÃO colocar variáveis no caminho porque dá erro na Cloudflare!!!)
if (process.platform === 'win32') {
    try { await import('../../../../../Functions/src/resources/@imports.js'); } catch (e) { throw e; }
} else {
    await import('../../../Functions/src/resources/@imports.js');
}


