// src\FLY_IO\src\Server\server.js

/*
 * SERVIDOR HTTP + WebSocket (Fly.io). Junta o antigo comunicacaoServer.js (salas) com o servidor de funções.
 * Toda entrada (HTTP GET/POST, WS legacy e WS avançado) vai para o handle(), que valida URL, senha, sala, tamanho do body e body; este arquivo só cuida de ENVIO/RESPOSTA das mensagens, SALAS, CONEXÕES e do transporte.
 * Aqui só existem checagens de ESTADO (a sala existe? o messageId está pendente?), que o handle não tem como saber.
 *
 *   HTTP   POST/GET  http://HOST?confSecurityPass=...            body: { room?, messageId?, maxAwait?, message }   (GET: &body={...})
 *                    http://HOST?confSecurityPass=...&action=GET_CLIENTS
 *   WS     ws://HOST?confSecurityPass=...&room=MINHA_SALA[&advanced=true]    (legacy e avançado mandam o MESMO body; 'advanced' só muda o ping/pong e o formato do retorno)
 *
 * Mensagem entregue ao cliente (servidor → cliente): { ret, msg, res: { messageId, maxAwait, message, roomOrigin, } }
 *   → o cliente executa runFunction(message) e, SE maxAwait > 0, responde { messageId, message: <retorno do runFunction> }. Com maxAwait = 0 NÃO responde.
 * Recusa de conexão WS: 4400 (faltou 'room'/'confSecurityPass') ou 4401 ('confSecurityPass' errado) → o cliente avançado NÃO reconecta. (o handle decide o código; aqui só fechamos)
 * Rate limit (por IP, ANTES do handle): HTTP → 429 sem body | WS conexão e WS mensagem → fecha com 4429 → o cliente avançado NÃO reconecta
 * Timeout: o cliente de destino não respondeu em maxAwait segundos → 'CLIENTE NÃO RESPONDEU A TEMPO' (máximo: maxAwaitMax, validado no handle)
 * Tags (prefixo do 'msg'): 'serverFlyio [HTTP]' e 'serverFlyio [WS]'
 * Keepalive (ping/pong, teste de mudo): tudo na checkConnection (utilities.js, variável notSendIsAlive)
 */

// IMPORTAR TUDO (LOCAL)
await import('../../../_functions/src/resources/@modules.js');

// LIBS (NATIVAS)
import http from 'http';

// LIBS (ADICIONAIS)
import { WebSocketServer } from 'ws';

// IMPORTAR MÓDULOS
import { setRet, genMessageId, checkConnection, checkConnectionDelay, formatDate, now, bodyBytesMaxWs, bodyBytesMaxHttp, portWsHttp, outRet, logConsole } from '../../../Functions/scripts/Server/utilities.js';

// IMPORTAR SERVER STUN (E INICIAR)
import('./serverStun.js');

// rooms[sala][clientId] = { ws, lastMessage, connection, advanced, type, } | pending[messageId] = { answer, tag, timer, }
// (rooms e pending SEM protótipo: sala/messageId vindos da rede, como '__proto__', não colidem com nada)
let rooms = Object.create(null), pending = Object.create(null); let genId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; // genId = id de CLIENTE (o de mensagem é o genMessageId)
let logError = ({ where, catchErr, }) => logConsole(`⚠️ [${where}] | ${String(catchErr?.stack ?? catchErr)}`);
let send = (ws, obj) => { if (ws.readyState !== 1) { return false; } ws.send(getTypeof(obj) === 'string' ? obj : JSON.stringify(obj)); return true; };

// Rede de segurança: NÃO substitui os try/catch, só evita que um erro esquecido derrube o servidor
process.on('uncaughtException', (catchErr) => logError({ 'where': 'uncaughtException', catchErr, })); process.on('unhandledRejection', (catchErr) => logError({ 'where': 'unhandledRejection', catchErr, }));

// ── MENSAGENS ('msg' do setRet): só as de ESTADO e de sucesso (as de validação de entrada ficam no handle) ──
let msgs = {
    'naoExisteRoom': (room) => `NÃO EXISTE room '${room}'`, 'naoExisteMessageId': (messageId) => `NÃO EXISTE messageId '${messageId}'`, 'clienteNaoRespondeu': `CLIENTE NÃO RESPONDEU A TEMPO`,
    'mensagemEnviada': `MENSAGEM ENVIADA`, 'mensagemRecebida': `MENSAGEM RECEBIDA`, 'respostaRecebida': `RESPOSTA RECEBIDA`, 'respostaEnviada': `RESPOSTA ENVIADA`, 'clients': `CLIENTS`,
    'mensagemNaoEnviada': `MENSAGEM NÃO ENVIADA (socket fechado)`, 'clienteDesconectou': `CLIENTE SE DESCONECTOU ANTES DO TEMPO`,
};

// ── ENVIAR para uma sala (o handle já validou room, message, messageId e maxAwait: número entre 0 e maxAwaitMax) ──
function sendMessage({ tag, roomDestination, maxAwait, message, messageId, roomOrigin, answer, }) {
    let members = rooms[roomDestination]; if (!members) { return answer(setRet({ tag, 'msg': msgs.naoExisteRoom(roomDestination), })); }
    let frame = JSON.stringify(setRet({ 'ret': true, 'tag': 'messageReceived [SERVER]', 'msg': msgs.mensagemRecebida, 'res': { messageId, maxAwait, roomOrigin, message, }, })); let clients = new Set();
    for (let [clientId, { ws, },] of Object.entries(members)) { if (send(ws, frame)) { clients.add(clientId); } } if (!clients.size) { return answer(setRet({ tag, 'msg': msgs.mensagemNaoEnviada, })); }
    if (maxAwait > 0) { pending[messageId] = { answer, tag, clients, 'timer': setTimeout(() => { delete pending[messageId]; answer(setRet({ tag, 'msg': msgs.clienteNaoRespondeu, })); }, maxAwait * 1000), }; }
    else { answer(setRet({ 'ret': true, tag, 'msg': msgs.mensagemEnviada, })); }
}

// Cliente saiu: tira ele dos pending; se era o ÚLTIMO que podia responder, falha na hora
function dropPendingClient({ clientId, }) {
    for (let [messageId, item,] of Object.entries(pending)) {
        if (!item.clients.delete(clientId) || item.clients.size) { continue; } clearTimeout(item.timer); delete pending[messageId]; item.answer(setRet({ 'tag': item.tag, 'msg': msgs.clienteDesconectou, }));
    }
}

// ── RESPONDER (a primeira resposta vale) ──────────────────────────────────────
// Quem responde recebe o retorno com a tag do SEU canal; quem enviou a mensagem recebe a resposta com a tag do canal DELE (guardada em pending)
function replyMessage({ tag, messageId, message, answer, }) {
    let item = pending[messageId]; if (!item) { return answer(setRet({ tag, 'msg': msgs.naoExisteMessageId(messageId), })); } clearTimeout(item.timer); delete pending[messageId];
    item.answer(setRet({ 'ret': true, 'tag': item.tag, 'msg': msgs.respostaRecebida, 'res': { messageId, message, }, })); answer(setRet({ 'ret': true, tag, 'msg': msgs.respostaEnviada, }));
}

// As duas funções que o handle recebe (só o Fly.io tem). Viram Promise: resolvem quando o destino responde, no timeout, ou na hora com maxAwait = 0
function createRoute({ label, roomOrigin, tag, }) {
    return {
        'sendToRoom': ({ room, maxAwait, messageId, message, }) => new Promise((resolve) => {
            messageId ||= genMessageId(label);
            sendMessage({ tag, 'roomDestination': room, maxAwait, message, messageId, roomOrigin, 'answer': (objRet) => resolve({ 'ret': objRet.ret, 'msg': objRet.msg, 'res': { messageId, ...objRet.res, }, }), });
        }), 'replyToMessage': ({ messageId, message, }) => new Promise((resolve) => { replyMessage({ tag, messageId, message, 'answer': resolve, }); }),
    };
}

// ── HTTP ──────────────────────────────────────────────────────────────────────
// Lê o corpo do POST como texto. Retorna null se passar de bodyBytesMaxHttp (corte de TRANSPORTE para não estourar memória: confere o Content-Length antes; depois, conta durante a leitura e DESCARTA o resto).
// Quem responde 'BODY MUITO GRANDE' ao cliente é o handle (body === null)
function readBody({ req, }) {
    return new Promise((resolve) => {
        if (Number(req.headers['content-length']) > bodyBytesMaxHttp) { return resolve(null); } let chunks = [], size = 0, done = false; let finish = (value) => { if (!done) { done = true; chunks = []; resolve(value); } };
        req.on('data', (chunk) => { if (done) { return; } size += chunk.length; if (size > bodyBytesMaxHttp) { return finish(null); } chunks.push(chunk); });
        req.on('end', () => finish(Buffer.concat(chunks).toString())); req.on('error', () => finish('')); req.on('close', () => finish(''));
    });
}

// Actions do HTTP: ?action=NOME (case sensitive). Cada uma recebe { tag } e devolve o objeto de retorno (setRet)
let actions = {
    'GET_CLIENTS': ({ tag, }) => {
        let res = {}; for (let [room, members,] of Object.entries(rooms)) { res[room] = { 'connections': Object.values(members).map(({ connection, type, }) => ({ connection, type, })), }; }
        return setRet({ 'ret': true, tag, 'msg': msgs.clients, 'res': { 'hour': formatDate({ 'full': true, }), ...res, }, }); // 'hour' criada DEPOIS e fica PRIMEIRA (obs.: uma sala chamada 'hour' sobrescreveria)
    },
};

function serverFlyio() {
    // ── HTTP (legacy)
    let app = http.createServer(async (req, res) => {
        let tag = 'serverFlyio [HTTP]'; let ip = req.headers['fly-client-ip'] || req.socket.remoteAddress;
        if (!rateLimit({ 'identification': `REQUEST-MESSAGE|${ip}`, 'maxCall': 120, 'windowSec': 60, })) { res.writeHead(429, { 'Access-Control-Allow-Origin': '*', }); return res.end(); }
        try {
            let getBody = async () => { let text = await readBody({ req, }); if (text === null) { res.setHeader('Connection', 'close'); } return text; }; // fecha a conexão se o body for grande demais
            let { status, headers, body, } = await handle({
                'isHttp': true, 'method': req.method, 'url': req.url, getBody, confSecurityPass, actions, tag, 'format': (obj) => outRet({ obj, }), ...createRoute({ 'label': 'LEGACY_HTTP', 'roomOrigin': 'LEGACY_HTTP', tag, }),
            }); res.writeHead(status, headers); res.end(body);
        } catch (catchErr) {
            logError({ 'where': 'HTTP erro', catchErr, }); if (res.writableEnded) { return; } if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', }); }
            res.end(JSON.stringify({ 'ret': false, 'msg': `${tag}: ERRO | ${catchErr}`, }));
        }
    });

    // ── WEBSOCKET (avançado e legacy)
    let wss = new WebSocketServer({ 'noServer': true, 'maxPayload': bodyBytesMaxWs * 2, }); wss.on('error', (catchErr) => logError({ 'where': 'WSS erro', catchErr, }));
    wss.on('connection', async (ws, req) => {
        let tag = 'serverFlyio [WS]', ip = req.headers['fly-client-ip'] || req.socket.remoteAddress; ws.on('error', (catchErr) => logError({ 'where': 'WS erro', catchErr, })); // SEM o listener um erro de socket derruba o servidor
        if (!rateLimit({ 'identification': `CONNECTION|${ip}`, 'maxCall': 10, 'windowSec': 60, })) { return ws.close(4429); }

        // CONEXÃO: o handle valida URL, senha (primeiro) e sala, e devolve { room, advanced, type }. Recusa → manda o motivo e fecha com o código que ele devolveu (4400 | 4401)
        let conn; try { conn = await handle({ 'phase': 'connect', 'url': req.url, 'headers': req.headers, confSecurityPass, tag, }); }
        catch (catchErr) { logError({ 'where': 'WS connect erro', catchErr, }); return ws.close(1011); } if (!conn.ret) { let { code, ...retRefused } = conn; send(ws, retRefused); return ws.close(code ?? 4400); }
        if (ws.readyState !== 1) { return; } let { 'room': roomCurrent, advanced, type, } = conn.res; ws['advanced'] = advanced;
        function alertConnection(live) { logConsole(`${live ? `🟢` : live === null ? `❌` : `🔴`} ${roomCurrent} (${advanced ? 'advanced' : 'legacy'})${live === null ? ` [não está vivo]` : ``}`); }

        // eslint-disable-next-line custom/regraA
        let clientId = genId(), client = { ws, 'lastMessage': now(), 'connection': formatDate(), advanced, type, }; (rooms[roomCurrent] ??= {})[clientId] = client; alertConnection(true); let keepAlive = checkConnection({
            'getLast': () => client.lastMessage, 'delay': advanced ? checkConnectionDelay * 2 : 60 * 60, 'pong': () => { if (ws.readyState === 1) { ws.send('pong'); } }, 'drop': () => { remove(null); ws.terminate(); },
        }); function remove(isDead) {
            keepAlive(); if (!rooms[roomCurrent]?.[clientId]) { return; } delete rooms[roomCurrent][clientId]; dropPendingClient({ clientId, });
            if (!Object.keys(rooms[roomCurrent]).length) { delete rooms[roomCurrent]; } alertConnection(isDead);
        }

        ws.on('close', () => { remove(); }); ws.on('message', async (raw) => {
            try {
                client.lastMessage = now(); let text = raw.toString();
                if (text === 'ping') { keepAlive.pong(); return; } // o cliente avançado usa o 'pong' para confirmar que foi aceito (a checkConnection decide se responde)
                if (!rateLimit({ 'identification': `REQUEST-MESSAGE|${ip}`, 'maxCall': 120, 'windowSec': 60, })) { return ws.close(4429); }
                // o handle valida tamanho (bodyBytes = bytes do frame, sem precisar de parse) e body. Legacy recebe o retorno no formato antigo (format); avançado recebe o objeto direto
                send(ws, await handle({ 'body': text, 'bodyBytes': raw.length, advanced, tag, ...createRoute({ 'label': 'LEGACY_WS', 'roomOrigin': roomCurrent, tag, }), }));
            } catch (catchErr) { logError({ 'where': 'WS message erro', catchErr, }); }
        });
    });

    app.on('upgrade', (req, socket, head) => { try { wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)); } catch (catchErr) { logError({ 'where': 'upgrade erro', catchErr, }); socket.destroy(); } });
    app.on('error', (catchErr) => { logError({ 'where': 'HTTP server erro', catchErr, }); process.exit(1); }); app.listen(portWsHttp, '0.0.0.0', () => logConsole(`<<<Server>>> RODANDO NA PORTA: ${portWsHttp} (WS/HTTP)`));
}

serverFlyio();


