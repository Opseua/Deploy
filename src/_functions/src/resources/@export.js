// src\_functions\src\resources\@export.js

// MANTER ANTES DO IMPORT!!!
globalThis['envTemp'] = process.env;

// LIBS (NATIVAS)
import fs from 'fs'; globalThis['_fs'] = fs;

// IMPORTAR TUDO
let rootImport = `${process.platform === 'win32' ? '../../' : ''}`;
try { await import(`${rootImport}../../../Functions/src/resources/@imports.js`); } catch (e) { throw e; } // MANTER DENTRO DE try catch!!!

// if (process.platform === 'win32') {
//     try { await import('../../../../../Functions/src/resources/@imports.js'); } catch (e) { throw e; }
// } else {
//     await import('../../../Functions/src/resources/@imports.js');
// }


