// src\FLY_IO\src\Connection\server.js

import http from 'http'; import { WebSocketServer } from 'ws';

await import('./_lastest/clientCreate.js'); let debug, portBridge = 8887, port = '8888', enc = new TextEncoder(), dec = new TextDecoder(), tag = `SERVER [node]`, psw = 'SENHA_AQUI'; debug = 2;
let client_ = clientCreate({ 'identification': 'BRIDGE', 'servers': [{ 'label': 'LOC', 'host': '127.0.0.1', port, },], }); globalThis.client = client_; await client_.ready; let getNc = () => client.connections.LOC?.nc;

// ── CLIENTES LEGACY (WebSocket) ───────────────────────────────────────────────
let legacyClients = new Map(); function socketSend(socket, msg) { if (socket.readyState === socket.OPEN) { socket.send(JSON.stringify(msg)); } }

function reorderRes({ data, idMessage, isReply = false, } = {}) {
    if (!data || typeof data !== 'object') { return data; } let { identification, maxAwait, message, ...rest } = data; let res = {};
    if (identification !== undefined) { res.identification = identification; } if (!isReply && idMessage) { res.idMessage = idMessage; }
    if (!isReply && maxAwait !== undefined) { res.maxAwait = maxAwait; } if (message !== undefined) { res.message = message; } return { ...res, ...rest, };
}

// ── REGISTRO DE MENSAGENS LEGACY ──────────────────────────────────────────────
let pendingMessages = new Map(); function genId() {
    let now = new Date(); let pad = (n) => String(n).padStart(2, '0'); let letters = Array.from({ 'length': 3, }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 26)]).join('');
    return `${pad(now.getMonth() + 1)}_${pad(now.getDate())}-${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}.${String(now.getMilliseconds()).padStart(3, '0')}-${letters}`;
}
setInterval(() => { let now = Date.now(); let ttl = 5 * 60 * 1000; for (let [id, { ts, },] of pendingMessages) { if (now - ts > ttl) { pendingMessages.delete(id); } } }, 60 * 1000);

function registerLegacy({ identification, socket, }) {
    let nc = getNc(); if (!nc || nc.isClosed()) { resWs(socket, `SEM CONEXÃO NATS`, true); return; } let sub = nc.subscribe(`msg.${identification}`); let pending = new Map(); legacyClients.set(socket, { sub, });
    socket.on('message', (raw) => {
        try {
            let body = JSON.parse(raw.toString()); let { idMessage, res, } = body;
            if (idMessage) {
                if (!pendingMessages.has(idMessage)) { socketSend(socket, { 'ret': false, 'msg': `${tag}: ERRO | NÃO EXISTE '${idMessage}'`, }); return; }
                let { replySubject, pending, } = pendingMessages.get(idMessage); let resData = typeof res === 'object' ? res : { 'message': res, };
                let reordered = reorderRes({ 'data': { identification, ...resData, }, 'isReply': true, }); if (pending.has(replySubject)) { pending.get(replySubject)(reordered); pending.delete(replySubject); }
                pendingMessages.delete(idMessage);
            }
        } catch { }
    });
    (async () => {
        for await (let msg of sub) {
            let data; try { data = JSON.parse(dec.decode(msg.data)); } catch { continue; } let needsReply = data.maxAwait > 0; if (!needsReply && msg.reply) { msg.respond(enc.encode('ok')); } let idMessage = null;
            if (needsReply && msg.reply) { idMessage = genId(); pendingMessages.set(idMessage, { 'replySubject': msg.reply, 'ts': Date.now(), pending, 'senderIdentification': data.identification, }); }
            socketSend(socket, { 'ret': true, 'msg': `${tag}: OK`, 'res': reorderRes({ data, idMessage, }), }); if (!needsReply || !msg.reply) { continue; }
            let timer = setTimeout(() => { pendingMessages.delete(idMessage); pending.delete(msg.reply); }, (data.maxAwait * 1000) + 500);
            pending.set(msg.reply, (res) => { clearTimeout(timer); pendingMessages.delete(idMessage); msg.respond(enc.encode(JSON.stringify(res))); });
        }
    })();
}

// ── DISPATCH ──────────────────────────────────────────────────────────────────
function unregisterLegacy(socket) { let client_ = legacyClients.get(socket); if (!client_) { return; } try { client_.sub.unsubscribe(); } catch { } legacyClients.delete(socket); }
async function dispatch({ params, }) {
    let { destination, maxAwait = 0, message, } = params; let result = await messageSend({ destination, maxAwait, message, });
    return { ...result, 'mode': params.mode, 'fileName': params.fileName, };
}

// ── RESPOSTA HTTP com mode ────────────────────────────────────────────────────
function sendResult({ result, res, }) {
    let { ret, msg, 'res': data, mode, fileName, } = result;
    if (!ret || !mode || !data) {
        res.writeHead(200, { 'Content-Type': 'application/json', }); return res.end(JSON.stringify({ ret, msg, 'res': data, }));
    }
    let content = typeof data === 'string' ? data : JSON.stringify(data);
    if (mode === 'htm') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', }); return res.end(content);
    }
    if (mode === 'dow') {
        let now = new Date(); let pad = (n) => String(n).padStart(2, '0'); let defaultName = `download-${pad(now.getMonth() + 1)}_${pad(now.getDate())}-${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}.txt`;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${fileName || defaultName}"`, }); return res.end(content);
    }
    res.writeHead(200, { 'Content-Type': 'application/json', }); res.end(JSON.stringify({ ret, msg, 'res': data, }));
}

// ── SERVER: HTTP (GET + POST)
function parseBody(req) {
    return new Promise((resolve, reject) => { let body = ''; req.on('data', chunk => body += chunk); req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } }); req.on('error', reject); });
}
function resHttp(res, msg) { res.writeHead(200, { 'Content-Type': 'application/json', }); res.end(JSON.stringify({ 'ret': false, 'msg': `${tag}: ERRO | ${msg}`, })); }
let app = http.createServer(async (req, res) => {
    let query = Object.fromEntries(new URLSearchParams(req.url.split('?')[1] || ''));
    try {
        if (psw !== query.psw) { return resHttp(res, `INFORMAR 'psw'`); }
        let id = query.identification || '?'; if (debug > 0) { console.log(`{ON}  (${id})`); } let params;
        if (req.method === 'GET') {
            params = { 'maxAwait': Number(query.maxAwait || 0), ...query, };
        } else if (req.method === 'POST') {
            let body = await parseBody(req); params = { 'maxAwait': Number(body.maxAwait || 0), ...body, 'identification': query.identification, };
        } else {
            return resHttp(res, 'Method Not Allowed');
        }
        let result = await dispatch({ params, }); if (debug > 0) { console.log(`{OFF} (${id})`); } sendResult({ result, res, });
    } catch (catchErr) { resHttp(res, catchErr.message); }
});

// ── SERVER: WS
function resWs(res, msg, close) { res.send(JSON.stringify({ 'ret': false, 'msg': `${tag}: ERRO | ${msg}`, })); if (close) { res.close(4000); } } let wss = new WebSocketServer({ 'noServer': true, });
wss.on('connection', (socket, req) => {
    let params = new URLSearchParams(req.url.split('?')[1] || ''); let identification = params.get('identification'); if (!identification) { return resWs(socket, `INFORMAR 'identification'`, true); }
    if (psw !== params.get('psw')) { return resWs(socket, `INFORMAR 'psw'`, true); } if (debug > 0) { console.log(`{ON}  (${identification})`); } registerLegacy({ identification, socket, });
    socket.on('close', () => { unregisterLegacy(socket); if (debug > 0) { console.log(`{OFF} (${identification})`); } });
    socket.on('message', async (raw) => {
        try {
            let body = JSON.parse(raw.toString()); if (body.idMessage) { return; } let params = { ...body, identification, 'maxAwait': Number(body.maxAwait || 0), };
            if (debug > 1) { console.log(`{ON}  (${identification}) →`, body.destination); } let result = await dispatch({ params, });
            if (debug > 1) { console.log(`{OFF} (${identification}) ←`, result.ret ? 'OK' : result.msg); } socketSend(socket, { 'ret': result.ret, 'msg': result.msg, 'res': result.res, });
        } catch (catchErr) { resWs(socket, `${catchErr.message}`); }
    });
});

await new Promise((resolve) => app.listen(portBridge, '0.0.0.0', resolve)); app.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)));
console.log(`🌐 [SER] http:// → ${portBridge} | ws:// → ${portBridge}`);

import('./serverStun.js');


