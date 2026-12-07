// src\CLOUDFLARE\src\Server\serverCloudflare.js

/* global WebSocketPair, Response */

// HANDLE da Cloudflare: só sabe iniciar o servidor aqui. Toda a lógica está em '_functions/src/scripts/Ws/handle.js'.
// O Durable Object ('Hub') é o "processo único" que guarda as salas (sem ele cada requisição cairia numa instância diferente do Worker).
// SEM hibernação: usa o 'accept()' padrão (não o 'acceptWebSocket'). As salas ficam em memória e o 'checkConnection' roda por conexão, igual ao Fly.io.

import { DurableObject } from 'cloudflare:workers';
import { handle } from '../../../_functions/src/scripts/Ws/handle.js';
import { checkConnection, getServerDelay, now, bodyBytesMaxWs } from '../../../_functions/src/scripts/Ws/utilities.js';

export class Hub extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        this.rooms = new Map(); // sala → Set de WebSockets
        this.clients = new WeakMap(); // ws → info (o que 'connect' devolveu)
        this.ws = handle({
            'confSecurityPass': () => this.env.confSecurityPass,
            'members': (room) => [...(this.rooms.get(room) ?? []),],
            'all': () => [...this.rooms.values(),].flatMap((set) => [...set,]),
            'info': (conn) => this.clients.get(conn),
            'send': (conn, text) => { try { conn.send(text); } catch { } },
        });
    }

    async fetch(request) {
        let headers = Object.fromEntries(request.headers);

        // WEBSOCKET
        if (String(headers['upgrade'] ?? '').toLowerCase() === 'websocket') {
            let [client, server,] = Object.values(new WebSocketPair()); server.accept(); let r = this.ws.connect({ 'url': request.url, headers, });
            if (!r.ok) { try { server.send(r.frame); } catch { } server.close(r.code, 'RECUSADO'); return new Response(null, { 'status': 101, 'webSocket': client, }); } // recusa: manda o motivo e fecha com 4400/4401

            let { room, advanced, } = r.info; let last = now(); this.clients.set(server, r.info); (this.rooms.get(room) ?? this.rooms.set(room, new Set()).get(room)).add(server);
            let remove = () => { stop(); let set = this.rooms.get(room); if (set) { set.delete(server); if (!set.size) { this.rooms.delete(room); } } };
            let stop = checkConnection({ 'getLast': () => last, 'delay': getServerDelay({ advanced, }), 'drop': () => { try { server.close(4408, 'INATIVO'); } catch { } remove(); }, }); // servidor mudo: derruba direto

            server.addEventListener('message', (event) => {
                let size = typeof event.data === 'string' ? new TextEncoder().encode(event.data).length : event.data.byteLength; // igual ao 'maxPayload' do 'ws' no Fly: frame acima de 2x o limite derruba a conexão (1009)
                if (size > bodyBytesMaxWs * 2) { try { server.close(1009); } catch { } return remove(); }
                last = now(); try { this.ws.message({ 'conn': server, 'raw': event.data, }); } catch (catchErr) { console.log(`⚠️ [WS message erro] | ${String(catchErr?.stack ?? catchErr)}`); }
            });
            // compatibility_date < 2026-04-07: o runtime NÃO responde o 'close' do cliente sozinho, é preciso chamar 'close()' (senão o cliente fica preso em CLOSING)
            server.addEventListener('close', (event) => { try { server.close(event.code, event.reason); } catch { try { server.close(); } catch { } } remove(); }); server.addEventListener('error', remove);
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
}

// WORKER: manda TUDO (HTTP e WS) para o MESMO Durable Object
export default {
    async fetch(request, env) { return env.HUB.get(env.HUB.idFromName('hub')).fetch(request); },
};