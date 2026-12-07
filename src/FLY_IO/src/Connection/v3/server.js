// server.js

/* eslint-disable custom/regraA */

/*
 * SERVIDOR de salas. Um servidor tem várias SALAS (rooms) e cada sala tem vários CLIENTES.
 * O servidor NÃO sabe (nem informa) se é "local" ou "web": quem dá nome ao servidor é o cliente avançado (o 'label' dele).
 *
 * ENTRADAS
 *   HTTP GET ou POST (outro método → erro)   http://127.0.0.1:8887?psw=...&...
 *     Validações, nesta ordem:
 *       1 → 'psw' (URL params) informado e correto
 *       2 → 'action' (URL params). Se informado, precisa existir em 'actions' (case sensitive) → senão 'action INVÁLIDO'. Com action o body é IGNORADO (no POST pode ir vazio)
 *           GET_CLIENTS → { ret, msg, res: { hour, SALA: { connections: [ { connection, advanced, type, } ] } } }   (type: BROWSER | POSTMAN | NODE, deduzido pelos headers)
 *       3 → sem 'action': 'body' = corpo do POST (URL param 'body' é ignorado no POST) | URL param 'body' (GET). Não informado → "INFORMAR 'body'" | JSON ruim → 'JSON INVÁLIDO'
 *     body NOVA:     { room, maxAwait?, messageId?, roomOrigin?, message }   → envia para uma sala e responde o resultado em JSON
 *                    (roomOrigin: usado pelo messageSend ao mandar por HTTP em nome de um cliente avançado. Sem ele fica 'LEGACY_HTTP')
 *     body RESPOSTA: { messageId, message }  (sem 'room')                    → responde a uma mensagem recebida (só vale se ela tinha maxAwait > 0)
 *     GET:  http://127.0.0.1:8887?psw=SENHA_AQUI&body={"room":"CLIENT_1","maxAwait":5,"message":"Quanto é 1+1?"}
 *     Status: 200 = sucesso | 400 = qualquer erro. O motivo vem no body: { ret: false, msg: 'SERVER [HTTP]: ERRO | ...' }
 *     (Todas as mensagens de retorno ficam no objeto 'msgs', sem texto repetido pelo código)
     Limite do body do POST: bodyBytesMaxHttp (50MB) → 'body MUITO GRANDE'
 *   WebSocket /?room=...&psw=...[&advanced=true]   (legacy e avançado são tratados IGUAL aqui; 'advanced' só muda o ping/pong)
 *     - LEGACY (sem advanced): fala com UM servidor, só recebe/manda mensagens.
 *     - AVANÇADO (advanced=true): pode estar em vários servidores; o CLIENTE manda 'ping' (texto) e o servidor derruba quem ficar 20s mudo.
 *     - Frame (texto enviado) com bodyBytesMaxWs (500KB) ou mais → { ret: false, msg: 'SERVER [WS]: ERRO | BODY MUITO GRANDE MANDE POR HTTP' } (o messageSend já faz isso sozinho)
 *       Acima de 2x esse valor a lib 'ws' derruba a conexão (maxPayload) antes mesmo de ler o frame, para proteger a memória
 *
 * MENSAGENS DO CLIENTE (WebSocket)
 *   NOVA:     { messageId?, room, maxAwait?, message }             → retorno chega como { ...setRet, messageId }
 *   RESPOSTA: { messageId, message }                               → retorno chega como { ...setRet, replyTo: messageId }
 *   MENSAGEM RECEBIDA (servidor → cliente): { ret, msg, res: { messageId, maxAwait, message, roomOrigin, } }
 *
 * 'room' = sala de DESTINO (no protocolo). Internamente o servidor chama de 'roomDestination'.
 *
 * messageId: se o cliente (legacy WS/HTTP) enviar, o servidor USA o dele. Senão gera 'YYYY_MM_DD-HH.MM.SS.SSS-LEGACY_WS' ou '-LEGACY_HTTP'.
 *
 * RECUSA DE CONEXÃO (WebSocket): valida ANTES de registrar o cliente. Manda { ret: false, msg: 'SERVER [WS]: ERRO | ...' } e fecha com
 *   4400 (faltou algo: 'room', 'psw') ou 4401 ('psw' errado) → o cliente avançado NÃO tenta reconectar.
 *   (códigos de fechamento WebSocket só vão de 3000 a 4999, por isso 4400/4401 em vez de 400/401)
 *
 * TIMEOUT: se o cliente de destino não responder em maxAwait segundos → 'CLIENTE NÃO RESPONDEU A TEMPO'. maxAwait máximo = maxAwaitMax (5 minutos)
 *
 * TAGS dos erros: 'SERVER [HTTP]' ou 'SERVER [WS]' (canal por onde chegou). 'messageSend' só aparece em validação do próprio messageSend (cliente)
 *
 * PROTEÇÃO CONTRA CRASH: try/catch em todo handler (HTTP, WS, upgrade) + listeners de 'error' (ws, wss, http) + process.on('uncaughtException'/'unhandledRejection') só logando
 */

import http from 'http'; import { WebSocketServer } from 'ws';
import { setRet, genMessageId, checkConnection, checkConnectionDelay, formatDate, now, psw, bodyBytesMaxWs, bodyBytesMaxHttp, maxAwaitMax } from './utilities.js';

// rooms[sala][clientId] = { ws, lastMessage, connection, advanced, type, } | pending[messageId] = { answer, tag, timer, }
// (rooms e pending SEM protótipo: sala/messageId vindos da rede, como '__proto__', não colidem com nada)
let port = 8887, rooms = Object.create(null), pending = Object.create(null);
let genId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; // genId = id de CLIENTE (o de mensagem é o genMessageId)
let send = (ws, obj) => { if (ws.readyState === 1) { ws.send(JSON.stringify(obj)); } };
let logError = ({ where, catchErr, }) => console.log(`⚠️ [${where}] | ${String(catchErr?.stack ?? catchErr)}`);

// Rede de segurança: NÃO substitui os try/catch, só evita que um erro esquecido derrube o servidor
process.on('uncaughtException', (catchErr) => logError({ 'where': 'uncaughtException', catchErr, }));
process.on('unhandledRejection', (catchErr) => logError({ 'where': 'unhandledRejection', catchErr, }));

// ── MENSAGENS ('msg' do setRet) ───────────────────────────────────────────────
// TODAS as mensagens de retorno ficam aqui (nada de texto repetido espalhado pelo código). As que precisam de valor são funções
let msgs = {
    'apenasGetOuPost': `APENAS GET OU POST`, 'urlInvalida': `URL INVÁLIDA`, 'jsonInvalido': `JSON INVÁLIDO`, 'erroInterno': `ERRO INTERNO`,
    'informarPsw': `INFORMAR 'psw'`, 'pswIncorreto': `'psw' INCORRETO`, 'informarRoom': `INFORMAR 'room'`, 'informarMessage': `INFORMAR 'message'`,
    'informarBodyOuAction': `INFORMAR 'body' OU 'action'`, 'informarRoomOuMessageId': `INFORMAR 'room' OU 'messageId' (PARA RESPOSTA)`, 'actionInvalido': `action INVÁLIDO`,
    'bodyMuitoGrandeHttp': `body MUITO GRANDE`, 'bodyMuitoGrandeWs': `BODY MUITO GRANDE MANDE POR HTTP`,
    'maxAwaitAcimaDoMaximo': (max) => `'maxAwait' ACIMA DO MÁXIMO (${max}s)`, 'naoExisteRoom': (room) => `NÃO EXISTE room '${room}'`, 'naoExisteMessageId': (messageId) => `NÃO EXISTE messageId '${messageId}'`,
    'clienteNaoRespondeu': `CLIENTE NÃO RESPONDEU A TEMPO`, 'mensagemEnviada': `MENSAGEM ENVIADA`, 'mensagemRecebida': `MENSAGEM RECEBIDA`,
    'respostaRecebida': `RESPOSTA RECEBIDA`, 'respostaEnviada': `RESPOSTA ENVIADA`, 'clients': `CLIENTS`,
};

// ── ENVIAR para uma sala ──────────────────────────────────────────────────────
function sendMessage({ tag, roomDestination, maxAwait, message, messageId, roomOrigin, answer, }) {
    let members = rooms[roomDestination]; if (!roomDestination || message === undefined) { return answer(setRet({ tag, 'msg': !roomDestination ? msgs.informarRoom : msgs.informarMessage, })); }
    maxAwait = Number(maxAwait) || 0; if (maxAwait > maxAwaitMax) { return answer(setRet({ tag, 'msg': msgs.maxAwaitAcimaDoMaximo(maxAwaitMax), })); }
    if (!members) { return answer(setRet({ tag, 'msg': msgs.naoExisteRoom(roomDestination), })); }
    if (maxAwait > 0) { pending[messageId] = { answer, tag, 'timer': setTimeout(() => { delete pending[messageId]; answer(setRet({ tag, 'msg': msgs.clienteNaoRespondeu, })); }, maxAwait * 1000), }; }
    for (let { ws, } of Object.values(members)) { send(ws, setRet({ 'ret': true, 'tag': 'messageReceived [SERVER]', 'msg': msgs.mensagemRecebida, 'res': { messageId, maxAwait, roomOrigin, message, }, })); }
    if (!(maxAwait > 0)) { answer(setRet({ 'ret': true, tag, 'msg': msgs.mensagemEnviada, })); }
}

// ── RESPONDER (a primeira resposta vale) ──────────────────────────────────────
// Quem responde recebe o retorno com a tag do SEU canal; quem enviou a mensagem recebe a resposta com a tag do canal DELE (guardada em pending)
function replyMessage({ tag, messageId, message, answer, }) {
    if (!messageId) { return answer(setRet({ tag, 'msg': msgs.informarRoomOuMessageId, })); } if (message === undefined) { return answer(setRet({ tag, 'msg': msgs.informarMessage, })); }
    let item = pending[messageId]; if (!item) { return answer(setRet({ tag, 'msg': msgs.naoExisteMessageId(messageId), })); } clearTimeout(item.timer); delete pending[messageId];
    item.answer(setRet({ 'ret': true, 'tag': item.tag, 'msg': msgs.respostaRecebida, 'res': { messageId, message, }, })); answer(setRet({ 'ret': true, tag, 'msg': msgs.respostaEnviada, }));
}

// ── HTTP ──────────────────────────────────────────────────────────────────────
// Lê o corpo do POST como texto. Retorna null se passar de bodyBytesMaxHttp (confere o Content-Length antes; depois, conta durante a leitura e DESCARTA o resto)
function readBody({ req, }) {
    return new Promise((resolve) => {
        if (Number(req.headers['content-length']) > bodyBytesMaxHttp) { return resolve(null); }
        let chunks = [], size = 0, done = false; let finish = (value) => { if (!done) { done = true; chunks = []; resolve(value); } };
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

// Tipo de quem conectou, deduzido pelos headers do upgrade (palpite): Postman → POSTMAN | tem Origin ou parece navegador (inclui extensão do Chrome) → BROWSER | resto → NODE
function getType({ headers, }) {
    let ua = String(headers['user-agent'] ?? ''); if (headers['origin'] || /mozilla/i.test(ua)) { return 'BROWSER'; } return (!ua || ua === 'node') ? 'NODE' : 'OUTRO';
}

let app = http.createServer(async (req, res) => {
    let tag = 'SERVER [HTTP]'; let raw;
    let answer = (objRet) => { if (res.headersSent) { return; } res.writeHead(objRet.ret ? 200 : 400, { 'Content-Type': 'application/json', }); res.end(JSON.stringify(objRet)); }; // 200 = ok | 400 = erro (motivo no body)
    try {
        if (req.method !== 'GET' && req.method !== 'POST') { return answer(setRet({ tag, 'msg': msgs.apenasGetOuPost, })); }
        let params; try { params = new URL(req.url, 'http://localhost').searchParams; } catch { return answer(setRet({ tag, 'msg': msgs.urlInvalida, })); }

        // 1 → psw
        let pswGiven = params.get('psw'); if (!pswGiven) { return answer(setRet({ tag, 'msg': msgs.informarPsw, })); } if (pswGiven !== psw) { return answer(setRet({ tag, 'msg': msgs.pswIncorreto, })); }

        // 2 → action (se informado: precisa existir e o body é ignorado)
        let action = params.get('action');
        if (action) { return Object.hasOwn(actions, action) ? answer(actions[action]({ tag, })) : answer(setRet({ tag, 'msg': msgs.actionInvalido, })); }

        // 3 → body (POST: corpo | GET: URL param 'body')
        if (req.method === 'POST') { raw = await readBody({ req, }); if (raw === null) { res.setHeader('Connection', 'close'); return answer(setRet({ tag, 'msg': msgs.bodyMuitoGrandeHttp, })); } }
        else { raw = params.get('body'); }
        if (!raw || !raw.trim()) { return answer(setRet({ tag, 'msg': msgs.informarBodyOuAction, })); }
        let body; try { body = JSON.parse(raw) || {}; } catch { return answer(setRet({ tag, 'msg': msgs.jsonInvalido, })); }

        let { room, messageId, maxAwait, roomOrigin, message, } = body;
        if (room) { // NOVA mensagem
            sendMessage({ tag, 'messageId': messageId || genMessageId('LEGACY_HTTP'), 'roomOrigin': (typeof roomOrigin === 'string' && roomOrigin) || 'LEGACY_HTTP', 'roomDestination': room, maxAwait, message, answer, });
        } else { // RESPOSTA a uma mensagem recebida (também é o caminho das respostas grandes enviadas pelo messageSend)
            replyMessage({ tag, messageId, message, answer, });
        }
    } catch (catchErr) { logError({ 'where': 'HTTP erro', catchErr, }); answer(setRet({ tag, 'msg': msgs.erroInterno, })); }
});

// ── WEBSOCKET (avançado e legacy) ─────────────────────────────────────────────
let wss = new WebSocketServer({ 'noServer': true, 'maxPayload': bodyBytesMaxWs * 2, }); // maxPayload = teto de proteção. Entre bodyBytesMaxWs e 2x o servidor ainda consegue responder 'BODY MUITO GRANDE'
wss.on('error', (catchErr) => logError({ 'where': 'WSS erro', catchErr, }));
wss.on('connection', (ws, req) => {
    let tag = 'SERVER [WS]'; ws.on('error', (catchErr) => logError({ 'where': 'WS erro', catchErr, })); // SEM este listener um erro de socket derruba o servidor

    let url; try { url = new URL(req.url, 'http://localhost'); } catch { send(ws, setRet({ tag, 'msg': msgs.urlInvalida, })); return ws.close(4400); }
    let roomCurrent = url.searchParams.get('room'); let advanced = url.searchParams.get('advanced') === 'true'; let pswGiven = url.searchParams.get('psw'); ws['advanced'] = advanced;

    // Recusa: manda o motivo e fecha com 4400 (faltou algo) ou 4401 (psw errado). Ordem: psw primeiro (não revela nada a quem não tem a senha)
    let erro = !pswGiven ? [4400, msgs.informarPsw,] : pswGiven !== psw ? [4401, msgs.pswIncorreto,] : !roomCurrent ? [4400, msgs.informarRoom,] : null;
    if (erro) { send(ws, setRet({ tag, 'msg': erro[1], })); return ws.close(erro[0]); }
    function alertConnection(connected) { console.log(`${connected ? `🟢` : `🔴`} ${roomCurrent} (${advanced ? 'advanced' : 'legacy'})`); }

    let clientId = genId(); let client = { ws, 'lastMessage': now(), 'connection': formatDate(), advanced, 'type': getType({ 'headers': req.headers, }), }; (rooms[roomCurrent] ??= {})[clientId] = client; alertConnection(true);
    let stop = checkConnection({ 'getLast': () => client.lastMessage, 'delay': advanced ? checkConnectionDelay * 2 : 60 * 60, 'drop': () => { remove(); ws.terminate(); }, });
    function remove() { stop(); if (!rooms[roomCurrent]?.[clientId]) { return; } delete rooms[roomCurrent][clientId]; if (!Object.keys(rooms[roomCurrent]).length) { delete rooms[roomCurrent]; } alertConnection(false); }

    ws.on('close', remove);
    ws.on('message', (raw) => {
        try {
            client.lastMessage = now(); if (raw.length >= bodyBytesMaxWs) { return send(ws, setRet({ tag, 'msg': msgs.bodyMuitoGrandeWs, })); } // raw.length = bytes do frame, sem precisar fazer parse
            let text = raw.toString(); if (text === 'ping') { if (ws.readyState === 1) { ws.send('pong'); } return; } // o cliente avançado usa este 'pong' para confirmar que foi aceito
            let body; try { body = JSON.parse(text) || {}; } catch { return send(ws, setRet({ tag, 'msg': msgs.jsonInvalido, })); }

            if (body.room) {
                // NOVA mensagem
                let messageId = body.messageId || genMessageId('LEGACY_WS');
                sendMessage({
                    tag, messageId, 'roomOrigin': roomCurrent, 'roomDestination': body.room, 'maxAwait': body.maxAwait, 'message': body.message,
                    'answer': (objRet) => send(ws, advanced ? { ...objRet, messageId, } : objRet),
                });
            } else {
                // RESPOSTA a uma mensagem recebida
                replyMessage({
                    tag, 'messageId': body.messageId, 'message': body.message,
                    'answer': (objRet) => send(ws, { ...objRet, 'replyTo': body.messageId, }),
                });
            }
        } catch (catchErr) { logError({ 'where': 'WS message erro', catchErr, }); }
    });
});
app.on('upgrade', (req, socket, head) => { try { wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)); } catch (catchErr) { logError({ 'where': 'upgrade erro', catchErr, }); socket.destroy(); } });
app.on('error', (catchErr) => { logError({ 'where': 'HTTP server erro', catchErr, }); process.exit(1); }); // ex.: EADDRINUSE (porta já em uso)
app.listen(port, '0.0.0.0', () => console.log(`🌐 [SER] RODANDO NA PORTA: ${port} (WS/HTTP)`));