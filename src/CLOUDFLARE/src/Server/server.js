/* eslint-disable no-undef */

// src\CLOUDFLARE\src\Server\server.js

let isInitialized = false;
export default {

    async fetch(request, env, ctx) {

        if (!isInitialized) {
            isInitialized = true;
            globalThis['envTemp'] = env;

            // LÓGICA DO SERVIDOR
            await import('../../../../src/_functions/src/scripts/handleServer.js');

            // [compartilhado]
            await import('../../../_functions/src/resources/@export.js');
        }

        try {

            let result = await handleServer({
                'method': request.method,
                'url': request.url,
                'headers': Object.fromEntries(request.headers),
                'getBody': async () => {
                    return await request.text();
                },
                'waitUntil': (p) => ctx.waitUntil(p),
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


