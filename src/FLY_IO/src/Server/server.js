// src\FLY_IO\src\Server\server.js

/* global runTeste */

import http from 'http';

// LÓGICA DO SERVIDOR
await import('../../../../src/_functions/src/scripts/httpHandle.js');

// [compartilhado]
await import('../../../_functions/src/resources/@export.js');

let PORT = 5555;
let server = http.createServer(async (req, res) => {

    try {

        let result = await httpHandle({
            'method': req.method,
            'url': req.url,
            'headers': req.headers,
            'getBody': async () => {
                let chunks = [];
                for await (let c of req) { chunks.push(c); }
                return Buffer.concat(chunks).toString('utf-8');
            },
            'flushHeaders': ({ status, headers, }) => {
                if (!res.headersSent) {
                    res.writeHead(status, headers);
                    res.flushHeaders();
                }
            },
        });

        if (!res.headersSent) {
            res.writeHead(result.status, result.headers);
        }
        res.end(result.body);

    } catch (e) {
        if (!res.headersSent) {
            res.writeHead(400, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*',
            });
        }
        res.end(JSON.stringify({ 'ret': false, 'msg': `SERVER: ERRO | ${e}`, }));
    }

});

server.listen(PORT, () => { console.log(`SERVER HTTP RODANDO NA PORTA ${PORT}`); });



// TESTES
if (engSystem === 'WINDOWS') {
    let rootImport = `${process.platform === 'win32' ? '../../' : ''}`;
    await import(`${rootImport}../Functions/src/teste.js`);

    console.log('→', 'server.js', 111);
    await prepareAll(); // PREPARAR TUDO ANTES DE INICIAR
    console.log('→', 'server.js', 222, config.passwordRaw);

    thisIgnore = runTeste; await runTeste();
}


