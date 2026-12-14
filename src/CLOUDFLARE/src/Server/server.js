// src\CLOUDFLARE\src\Server\server.js

// Só HTTP. Não envia nada a clientes: sem sendToRoom/replyToMessage o handle ignora room, maxAwait e messageId e executa 'message' aqui mesmo
let isInitialized; let tag = 'serverCloudflare';
async function serverCloudflare({ request, env, ctx, } = {}) {
    try {
        if (!isInitialized) {
            globalThis['envTemp'] = env;

            // IMPORTAR TUDO (LOCAL)
            await import('../../../_functions/src/resources/@modules.js');

            isInitialized = true;
        }

        if (!rateLimit({ 'identification': `REQUEST-MESSAGE|${request.headers.get('cf-connecting-ip')}`, 'maxCall': 120, 'windowSec': 60, })) {
            return new Response(null, { 'status': 429, 'headers': { 'Access-Control-Allow-Origin': '*', }, });
        }

        let { status, headers, body, } = await handle({
            'isHttp': true, 'method': request.method, 'url': request.url, 'getBody': () => request.text(), 'confSecurityPass': env.confSecurityPass, tag, 'waitUntil': (p) => ctx.waitUntil(p),
        });
        return new Response(body, { status, headers, });
    } catch (catchErr) {
        return new Response(JSON.stringify({ 'ret': false, 'msg': `${tag}: ERRO | ${catchErr}`, }), { 'status': 502, 'headers': { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', }, });
    }
}

export default { fetch(request, env, ctx) { return serverCloudflare({ request, env, ctx, }); }, };


