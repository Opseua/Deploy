// src\_functions\src\scripts\Ws\handle.js

/*
 * LÓGICA do servidor WS (salas, maxAwait, resposta por messageId, HTTP GET/POST, GET_CLIENTS). NADA daqui sabe de provedor.
 * Quem sabe de provedor é o HANDLE (src\CLOUDFLARE\src\Ws\server.js e src\FLY_IO\src\Ws\server.js): ele só entrega 'host' e repassa os eventos.
 *
 *   let ws = handle({ confSecurityPass, members, all, info, send, });
 *     confSecurityPass     → () => senha do servidor
 *     members              → (room) => [conexões da sala]                 (a conexão é o objeto do provedor: WebSocket do 'ws' no Fly, WebSocket do Durable Object na Cloudflare)
 *     all                  → () => [todas as conexões]                    (GET_CLIENTS)
 *     info                 → (conn) => { room, advanced, connection, type, }   (o que 'connect' devolveu em 'info', guardado pelo handle)
 *     send                 → (conn, text) => void                         (NÃO pode lançar erro se a conexão já caiu)
 *
 *   ws.http({ method, url, getBody, })  → Promise<{ status, headers, body, }>   getBody(maxBytes) → string | null (null = passou do limite)
 *   ws.connect({ url, headers, })       → { ok: true, info, } | { ok: false, code, frame, }   (recusa: mandar 'frame', fechar com 'code')
 *   ws.message({ conn, raw, })          → void   (texto ou bytes do frame recebido)
 */

import { setRet, formatDate, genMessageId, bodyBytesMaxWs, bodyBytesMaxHttp, maxAwaitMax } from './utilities.js';

let byteLength = (raw) => typeof raw === 'string' ? new TextEncoder().encode(raw).length : raw.byteLength;
function getType(headers = {}) { // palpite pelos headers do upgrade (chaves em minúsculo)
    let ua = String(headers['user-agent'] ?? ''); if (headers['origin'] || /mozilla/i.test(ua)) { return 'BROWSER'; } return (!ua || ua === 'node') ? 'NODE' : 'OUTRO';
}

let msgs = {
    'apenasGetOuPost': `APENAS GET OU POST`, 'urlInvalida': `URL INVÁLIDA`, 'jsonInvalido': `JSON INVÁLIDO`, 'erroInterno': `ERRO INTERNO`,
    'informarConfSecurityPass': `INFORMAR 'confSecurityPass'`, 'confSecurityPassIncorreto': `'confSecurityPass' INCORRETO`, 'informarRoom': `INFORMAR 'room'`, 'informarMessage': `INFORMAR 'message'`,
    'roomInvalida': `'room' INVÁLIDA (MÁXIMO 256 CARACTERES)`, 'informarBodyOuAction': `INFORMAR 'body' OU 'action'`, 'informarRoomOuMessageId': `INFORMAR 'room' OU 'messageId' (PARA RESPOSTA)`,
    'actionInvalido': `action INVÁLIDO`, 'bodyMuitoGrandeHttp': `body MUITO GRANDE`, 'bodyMuitoGrandeWs': `BODY MUITO GRANDE MANDE POR HTTP`,
    'maxAwaitAcimaDoMaximo': (max) => `'maxAwait' ACIMA DO MÁXIMO (${max}s)`, 'naoExisteRoom': (room) => `NÃO EXISTE room '${room}'`, 'naoExisteMessageId': (messageId) => `NÃO EXISTE messageId '${messageId}'`,
    'clienteNaoRespondeu': `CLIENTE NÃO RESPONDEU A TEMPO`, 'mensagemEnviada': `MENSAGEM ENVIADA`, 'mensagemRecebida': `MENSAGEM RECEBIDA`,
    'respostaRecebida': `RESPOSTA RECEBIDA`, 'respostaEnviada': `RESPOSTA ENVIADA`, 'clients': `CLIENTS`,
};

export function handle({ confSecurityPass, members, all, info, send, }) {
    let pending = Object.create(null); // pending[messageId] = { answer, tag, timer, } (em memória, como no servidor Node original)
    let sendObj = (conn, obj) => { try { send(conn, JSON.stringify(obj)); } catch { } };

    // ── ENVIAR para uma sala (quem está na sala de destino recebe, inclusive o remetente se estiver nela) ──
    function sendMessage({ tag, roomDestination, maxAwait, message, messageId, roomOrigin, answer, }) {
        if (!roomDestination || message === undefined) { return answer(setRet({ tag, 'msg': !roomDestination ? msgs.informarRoom : msgs.informarMessage, })); }
        maxAwait = Number(maxAwait) || 0; if (maxAwait > maxAwaitMax) { return answer(setRet({ tag, 'msg': msgs.maxAwaitAcimaDoMaximo(maxAwaitMax), })); }
        let list = roomDestination.length <= 256 ? members(roomDestination) : []; if (!list.length) { return answer(setRet({ tag, 'msg': msgs.naoExisteRoom(roomDestination), })); }
        if (maxAwait > 0) { pending[messageId] = { answer, tag, 'timer': setTimeout(() => { delete pending[messageId]; answer(setRet({ tag, 'msg': msgs.clienteNaoRespondeu, })); }, maxAwait * 1000), }; }
        for (let conn of list) { sendObj(conn, setRet({ 'ret': true, 'tag': 'messageReceived [SERVER]', 'msg': msgs.mensagemRecebida, 'res': { messageId, maxAwait, roomOrigin, message, }, })); }
        if (!(maxAwait > 0)) { answer(setRet({ 'ret': true, tag, 'msg': msgs.mensagemEnviada, })); }
    }

    // ── RESPONDER (a primeira resposta vale) ──
    function replyMessage({ tag, messageId, message, answer, }) {
        if (!messageId) { return answer(setRet({ tag, 'msg': msgs.informarRoomOuMessageId, })); } if (message === undefined) { return answer(setRet({ tag, 'msg': msgs.informarMessage, })); }
        let item = pending[messageId]; if (!item) { return answer(setRet({ tag, 'msg': msgs.naoExisteMessageId(messageId), })); } clearTimeout(item.timer); delete pending[messageId];
        item.answer(setRet({ 'ret': true, 'tag': item.tag, 'msg': msgs.respostaRecebida, 'res': { messageId, message, }, })); answer(setRet({ 'ret': true, tag, 'msg': msgs.respostaEnviada, }));
    }

    // ── HTTP ──
    let actions = {
        'GET_CLIENTS': ({ tag, }) => {
            let res = Object.create(null); for (let conn of all()) { let { room, connection, type, } = info(conn) ?? {}; (res[room] ??= { 'connections': [], }).connections.push({ connection, type, }); }
            return setRet({ 'ret': true, tag, 'msg': msgs.clients, 'res': { 'hour': formatDate({ 'full': true, }), ...res, }, });
        },
    };

    async function http({ method, url, getBody, }) {
        let tag = 'SERVER [HTTP]'; let reply = (objRet) => ({ 'status': objRet.ret ? 200 : 400, 'headers': { 'Content-Type': 'application/json', }, 'body': JSON.stringify(objRet), });
        try {
            if (method !== 'GET' && method !== 'POST') { return reply(setRet({ tag, 'msg': msgs.apenasGetOuPost, })); }
            let params; try { params = new URL(url, 'http://localhost').searchParams; } catch { return reply(setRet({ tag, 'msg': msgs.urlInvalida, })); }

            let confSecurityPassGiven = params.get('confSecurityPass'); if (!confSecurityPassGiven) { return reply(setRet({ tag, 'msg': msgs.informarConfSecurityPass, })); }
            if (confSecurityPassGiven !== confSecurityPass()) { return reply(setRet({ tag, 'msg': msgs.confSecurityPassIncorreto, })); }

            let action = params.get('action');
            if (action) { return Object.hasOwn(actions, action) ? reply(actions[action]({ tag, })) : reply(setRet({ tag, 'msg': msgs.actionInvalido, })); }

            let raw; if (method === 'POST') { raw = await getBody(bodyBytesMaxHttp); if (raw === null) { return reply(setRet({ tag, 'msg': msgs.bodyMuitoGrandeHttp, })); } } else { raw = params.get('body'); }
            if (!raw || !raw.trim()) { return reply(setRet({ tag, 'msg': msgs.informarBodyOuAction, })); }
            let body; try { body = JSON.parse(raw) || {}; } catch { return reply(setRet({ tag, 'msg': msgs.jsonInvalido, })); }

            let { room, messageId, maxAwait, roomOrigin, message, } = body;
            return await new Promise((resolve) => { // só responde quando o 'answer' for chamado (com maxAwait fica esperando o cliente responder)
                let answer = (objRet) => resolve(reply(objRet));
                if (room) {
                    sendMessage({
                        tag, 'messageId': messageId || genMessageId('LEGACY_HTTP'), 'roomOrigin': (typeof roomOrigin === 'string' && roomOrigin) || 'LEGACY_HTTP', 'roomDestination': room, maxAwait, message, answer,
                    });
                }
                else { replyMessage({ tag, messageId, message, answer, }); }
            });
        } catch (catchErr) { console.log(`⚠️ [HTTP erro] | ${String(catchErr?.stack ?? catchErr)}`); return reply(setRet({ tag, 'msg': msgs.erroInterno, })); }
    }

    // ── WEBSOCKET: validar a conexão (o handle aceita ou recusa conforme o retorno) ──
    function connect({ url, headers, }) {
        let tag = 'SERVER [WS]'; let refuse = (code, msg) => ({ 'ok': false, code, 'frame': JSON.stringify(setRet({ tag, msg, })), });
        let params; try { params = new URL(url, 'http://localhost').searchParams; } catch { return refuse(4400, msgs.urlInvalida); }
        let room = params.get('room'), advanced = params.get('advanced') === 'true', confSecurityPassGiven = params.get('confSecurityPass');
        if (!confSecurityPassGiven) { return refuse(4400, msgs.informarConfSecurityPass); }
        if (confSecurityPassGiven !== confSecurityPass()) { return refuse(4401, msgs.confSecurityPassIncorreto); } // confSecurityPass primeiro (não revela nada a quem não tem a senha)
        if (!room) { return refuse(4400, msgs.informarRoom); } if (room.length > 256) { return refuse(4400, msgs.roomInvalida); }
        return { 'ok': true, 'info': { room, advanced, 'connection': formatDate(), 'type': getType(headers), }, };
    }

    // ── WEBSOCKET: mensagem recebida ──
    function message({ conn, raw, }) {
        let tag = 'SERVER [WS]';
        try {
            let { 'room': roomCurrent, advanced, } = info(conn) ?? {};
            if (byteLength(raw) >= bodyBytesMaxWs) { return sendObj(conn, setRet({ tag, 'msg': msgs.bodyMuitoGrandeWs, })); }
            let text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw); if (text === 'ping') { return send(conn, 'pong'); }
            let body; try { body = JSON.parse(text) || {}; } catch { return sendObj(conn, setRet({ tag, 'msg': msgs.jsonInvalido, })); }

            if (body.room) { // NOVA mensagem
                let messageId = body.messageId || genMessageId('LEGACY_WS');
                sendMessage({
                    tag, messageId, 'roomOrigin': roomCurrent, 'roomDestination': body.room, 'maxAwait': body.maxAwait, 'message': body.message,
                    'answer': (objRet) => sendObj(conn, advanced ? { ...objRet, messageId, } : objRet),
                });
            } else { // RESPOSTA
                replyMessage({ tag, 'messageId': body.messageId, 'message': body.message, 'answer': (objRet) => sendObj(conn, { ...objRet, 'replyTo': body.messageId, }), });
            }
        } catch (catchErr) { console.log(`⚠️ [WS message erro] | ${String(catchErr?.stack ?? catchErr)}`); }
    }

    return { http, connect, message, };
}
