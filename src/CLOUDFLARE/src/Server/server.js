/* eslint-disable no-undef */

// src\CLOUDFLARE\src\Server\wrangler.toml

let isInitialized = false;
export default {

    async fetch(request, env) {

        if (!isInitialized) {
            isInitialized = true;
            globalThis['envTemp'] = env;

            // LÓGICA DO SERVIDOR
            await import('../../../../src/_functions/src/scripts/httpHandle.js');

            // [compartilhado]
            await import('../../../_functions/src/resources/@export.js');
        }

        // let { readable, writable, } = new TransformStream();
        // let writer = writable.getWriter();

        // httpHandle({
        //     'method': request.method,
        //     'url': request.url,
        //     'headers': Object.fromEntries(request.headers),
        //     'getBody': async () => {
        //         return await request.text();
        //     },
        //     'flushHeaders': () => { },
        // }).then(result => {
        //     writer.write(new TextEncoder().encode(result.body));
        //     writer.close();
        // }).catch(err => {
        //     writer.write(new TextEncoder().encode(JSON.stringify({ 'ret': false, 'msg': `SERVER ERRO: ${err}`, })));
        //     writer.close();
        // });

        // return new Response(readable, {
        //     'status': 200,
        //     'headers': { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', },
        // });

        try {

            let result = await httpHandle({
                'method': request.method,
                'url': request.url,
                'headers': Object.fromEntries(request.headers),
                'getBody': async () => {
                    return await request.text();
                },
                'flushHeaders': () => { },
            });

            return new Response([204, 205, 304,].includes(result.status) ? null : result.body, {
                'status': result.status,
                'headers': { 'Access-Control-Allow-Origin': '*', ...result.headers, },
            });

        } catch (e) {
            return new Response(JSON.stringify({ 'ret': false, 'msg': `SERVER: ERRO | ${e}`, }), {
                'status': 400,
                'headers': { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', },
            });
        }

    },

};


