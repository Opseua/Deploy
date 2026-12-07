// src\FLY_IO\src\Ws\server.js

// HANDLE do Fly.io: só sabe iniciar o servidor aqui (http + 'ws' do Node). Toda a lógica está em '_functions/src/scripts/handleWs.js'.
// Aqui as salas ficam em memória (um único processo), igual ao servidor Node original.

import http from 'http'; import { WebSocketServer } from 'ws';
import { createWs, bodyBytesMaxWs } from '../../../_functions/src/scripts/handleWs.js';

let PORT = 8887, idleAdvanced = 20 * 1000, idleLegacy = 60 * 60 * 1000; // derruba quem ficar mudo: avançado 20s (ele manda 'ping') | legacy 1h
let rooms = new Map(); // sala → Set de WebSockets
let logError = ({ where, catchErr, }) => console.log(`⚠️ [${where}] | ${String(catchErr?.stack ?? catchErr)}`);

let core = createWs({
    'psw': () => process.env.PSW,
    'members': (room) => [...(rooms.get(room) ?? []),],
    'all': () => [...rooms.values(),].flatMap((set) => [...set,]),
    'info': (conn) => conn['info'],
    'send': (conn, text) => { if (conn.readyState === 1) { conn.send(text); } },
});

// HTTP
let server = http.createServer(async (req, res) => {
    try {
        let result = await core.http({
            'method': req.method, 'url': req.url,
            'getBody': (maxBytes) => new Promise((resolve) => {
                if (Number(req.headers['content-length']) > maxBytes) { res.setHeader('Connection', 'close'); return resolve(null); }
                let chunks = [], size = 0, done = false; let finish = (value) => { if (!done) { done = true; chunks = []; resolve(value); } };
                req.on('data', (chunk) => { if (done) { return; } size += chunk.length; if (size > maxBytes) { res.setHeader('Connection', 'close'); return finish(null); } chunks.push(chunk); });
                req.on('end', () => finish(Buffer.concat(chunks).toString())); req.on('error', () => finish('')); req.on('close', () => finish(''));
            }),
        });
        res.writeHead(result.status, result.headers); res.end(result.body);
    } catch (catchErr) {
        logError({ 'where': 'HTTP erro', catchErr, }); if (!res.headersSent) { res.writeHead(400, { 'Content-Type': 'application/json', }); }
        res.end(JSON.stringify({ 'ret': false, 'msg': 'SERVER [HTTP]: ERRO | ERRO INTERNO', }));
    }
});

// WEBSOCKET
let wss = new WebSocketServer({ 'noServer': true, 'maxPayload': bodyBytesMaxWs * 2, }); wss.on('error', (catchErr) => logError({ 'where': 'WSS erro', catchErr, }));
wss.on('connection', (ws, req) => {
    ws.on('error', (catchErr) => logError({ 'where': 'WS erro', catchErr, }));
    let r = core.connect({ 'url': req.url, 'headers': req.headers, }); if (!r.ok) { ws.send(r.frame); return ws.close(r.code); } // recusa: manda o motivo e fecha com 4400/4401

    ws['info'] = r.info; ws['last'] = Date.now(); let { room, advanced, } = r.info; (rooms.get(room) ?? rooms.set(room, new Set()).get(room)).add(ws); console.log(`🟢 ${room} (${advanced ? 'advanced' : 'legacy'})`);
    ws.on('message', (raw) => { ws['last'] = Date.now(); try { core.message({ 'conn': ws, raw, }); } catch (catchErr) { logError({ 'where': 'WS message erro', catchErr, }); } });
    ws.on('close', () => { let set = rooms.get(room); if (set) { set.delete(ws); if (!set.size) { rooms.delete(room); } } console.log(`🔴 ${room} (${advanced ? 'advanced' : 'legacy'})`); });
});
server.on('upgrade', (req, socket, head) => { try { wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)); } catch (catchErr) { logError({ 'where': 'upgrade erro', catchErr, }); socket.destroy(); } });

// DERRUBAR QUEM FICOU MUDO
setInterval(() => { for (let set of rooms.values()) { for (let ws of set) { if (Date.now() - ws['last'] >= (ws['info'].advanced ? idleAdvanced : idleLegacy)) { ws.terminate(); } } } }, 5000);

server.on('error', (catchErr) => { logError({ 'where': 'HTTP server erro', catchErr, }); process.exit(1); });
server.listen(PORT, '0.0.0.0', () => console.log(`🌐 [Ws] RODANDO NA PORTA: ${PORT} (WS/HTTP)`));
