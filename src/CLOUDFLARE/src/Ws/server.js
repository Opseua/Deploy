// src\CLOUDFLARE\src\Ws\server.js

/* global WebSocketRequestResponsePair, WebSocketPair, Response */

// HANDLE da Cloudflare: só sabe iniciar o servidor aqui. Toda a lógica está em '_functions/src/scripts/handleWs.js'.
// O Durable Object ('Hub') é o "processo único" que guarda as salas (sem ele cada requisição cairia numa instância diferente do Worker).

import { DurableObject } from 'cloudflare:workers';
import { createWs } from '../../../_functions/src/scripts/handleWs.js';

export class Hub extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // 'ping' → 'pong' sem acordar o Durable Object
        this.ws = createWs({
            'psw': () => this.env.PSW,
            'members': (room) => this.ctx.getWebSockets(room), // a sala é a TAG do WebSocket
            'all': () => this.ctx.getWebSockets(),
            'info': (conn) => conn.deserializeAttachment(),
            'send': (conn, text) => { try { conn.send(text); } catch { } },
        });
    }

    async fetch(request) {
        let headers = Object.fromEntries(request.headers);

        // WEBSOCKET
        if (headers['upgrade'] === 'websocket') {
            let [client, server,] = Object.values(new WebSocketPair()); let r = this.ws.connect({ 'url': request.url, headers, });
            if (!r.ok) { server.accept(); try { server.send(r.frame); } catch { } server.close(r.code, 'RECUSADO'); } // recusa: manda o motivo e fecha com 4400/4401
            else { this.ctx.acceptWebSocket(server, [r.info.room,]); server.serializeAttachment(r.info); }
            return new Response(null, { 'status': 101, 'webSocket': client, });
        }

        // HTTP
        let result = await this.ws.http({
            'method': request.method, 'url': request.url,
            'getBody': async (maxBytes) => {
                if (Number(request.headers.get('content-length')) > maxBytes) { return null; }
                let buffer = await request.arrayBuffer(); return buffer.byteLength > maxBytes ? null : new TextDecoder().decode(buffer);
            },
        });
        return new Response(result.body, { 'status': result.status, 'headers': result.headers, });
    }

    async webSocketMessage(ws, raw) { this.ws.message({ 'conn': ws, raw, }); }
    async webSocketClose(ws, code) { try { ws.close(code >= 3000 && code <= 4999 ? code : 1000); } catch { } }
    async webSocketError(ws, error) { console.log(`⚠️ [WS erro] | ${String(error)}`); try { ws.close(1011); } catch { } }
}

// WORKER: manda TUDO (HTTP e WS) para o MESMO Durable Object
export default {
    async fetch(request, env) { return env.HUB.get(env.HUB.idFromName('hub')).fetch(request); },
};
