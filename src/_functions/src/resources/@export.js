// src\_functions\src\resources\@export.js

// MANTER ANTES DO IMPORT!!!
globalThis['envTemp'] = process.env;

// LIBS (NATIVAS)
import fs from 'fs'; globalThis['_fs'] = fs;

// CAMINHO PADRÃO DE IMPORT
// let rootImport = `${process.platform === 'win32' ? '../../' : ''}`;

// IMPORTAR TUDO
// await import(`${rootImport}../../../Functions/src/resources/@imports.js`);
if (process.platform === 'win32') {
    await import('../../../../../Functions/src/resources/@imports.js');
} else {
    await import('../../../Functions/src/resources/@imports.js');
}

// if (process.platform === 'win32') {
//     try { await import('../../../../../Functions/src/resources/@imports.js'); } catch (e) { throw e; }
// } else {
//     await import('../../../Functions/src/resources/@imports.js');
// }