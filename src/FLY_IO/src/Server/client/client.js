// client.js

/*
 * Cliente AVANÇADO: conecta em VÁRIOS servidores ao mesmo tempo (cada um identificado por um 'label' ÚNICO).
 *
 * clientConnect([ { label, room, host?, port?, confSecurityPass? }, ... ])
 *   label → OBRIGATÓRIO e ÚNICO (não repete nem com host diferente). Ex.: 'LOC', 'WEB', 'WEB2'
 *   room  → OBRIGATÓRIO. Sala deste cliente DENTRO desse servidor (é por ela que ele recebe mensagens)
 *   host  → OBRIGATÓRIO, exceto para label 'LOC' (padrão '127.0.0.1'). Se informado em 'LOC', é respeitado
 *   port  → opcional (string ou número) | confSecurityPass → opcional. Padrões nas constantes abaixo
 *
 * LOGS (um por servidor, [i] = posição no array):  [0] LOC → 🟢 CONECTADO!  |  [1] WEB → ⚠️ ERRO: INFORMAR 'host'
 *
 * IMPORTAÇÃO (um import só): import { clientConnect, messageSend, messageReceived } from './client.js';
 *
 * REGRAS
 *   - Erro de validação (INFORMAR 'label'/'room'/'host', JÁ EXISTE) e recusa do servidor (código 4400/4401) → NÃO tenta reconectar.
 *   - Queda ou servidor fora do ar → tenta de novo a cada 5s, para sempre (log 🟡).
 *   - O 'await clientConnect(...)' só termina quando TODOS os servidores válidos conectarem (ou forem recusados).
 *     Para NÃO travar o código, chame SEM await.
 *   - Retorna nada; o console é o retorno.
 *
 * PROTOCOLO COM O SERVIDOR (cliente avançado manda ?advanced=true)
 *   - O servidor valida (confSecurityPass, room) ANTES de registrar o cliente. Se recusar, manda { ret: false, msg: 'SERVER [WS]: ERRO | ...' }
 *     e fecha com o código 4400 (faltou algo: room, confSecurityPass...) ou 4401 (confSecurityPass errado). Igual para legacy e avançado.
 *     (WebSocket só aceita códigos de fechamento 3000-4999, por isso 4400/4401 em vez de 400/401)
 *   - O 'open' do socket vem ANTES da recusa, então não dá para confiar nele. Por isso, ao abrir mandamos 'ping' e só damos 🟢
 *     no primeiro 'pong' (servidor que recusou nunca responde pong).
 *   - Frames com 'messageId'/'replyTo' no topo são RETORNOS dos nossos envios → resolvem a promise do messageSend.
 *   - Frames com 'res' são mensagens de outros clientes → vão para dispatchMessage({ obj, label }), que entrega aos blocos registrados com messageReceived(...) (ver messageReceived.js).
 */

import { dispatchMessage } from './messageReceived.js';
import { checkConnection, now, portWsHttp } from '../../../../_functions/src/scripts/Ws/utilities.js';
import { connections, origin, failPending, resolvePending } from './messageSend.js';
let confSecurityPass = process.env.confSecurityPass;

// Re-exporta para o clientRun.js (e qualquer outro arquivo) importar TUDO de './client.js', sem precisar importar os outros arquivos
export { messageSend } from './messageSend.js'; export { messageReceived } from './messageReceived.js';

let WS = globalThis.WebSocket ?? (await import('ws')).default; // Chrome e Node 22+: nativo | Node antigo: lib ws

let hostLoc = '127.0.0.1', retryDelay = 5; // retryDelay em segundos
let fatalCodes = [4400, 4401,]; // o servidor recusou a conexão → não adianta tentar de novo

export async function clientConnect(servers = []) {
    await Promise.all([].concat(servers).map((server, index) => connectServer({ index, ...server, })));
}

function connectServer(inf = {}) {
    let { index, label, room, host, port = portWsHttp, } = inf;
    return new Promise((resolve) => { // resolve = "este servidor terminou a 1ª tentativa" (conectou, foi recusado ou é inválido)
        let tag = `[${index}] ${label || '???'}`; function alertConnection(emoji, msg) { console.log(`${emoji} ${tag}${msg ? ` ${msg}` : ``}`); } let fail = (msg) => { alertConnection('⚠️', `ERRO: ${msg}`); resolve(); };

        // Validações (nesta ordem). Nada é registrado em 'connections' se falhar
        if (!label) { return fail(`INFORMAR 'label'`); } if (!room) { return fail(`INFORMAR 'room'`); } host = host || (label === 'LOC' ? hostLoc : null);
        if (!host) { return fail(`INFORMAR 'host'`); } if (connections[label]) { return fail(`JÁ EXISTE`); }

        let conn = connections[label] = { // registrado já (síncrono) para o próximo item do array detectar duplicado
            'ws': null, 'lastMessage': now(), 'lastSent': now(), host, port, room, 'confSecurityPass': inf.confSecurityPass || confSecurityPass,
        };

        (function open() { // cada chamada = uma tentativa de conexão (um novo socket)
            let ws = new WS(`ws://${host}${port ? `:${port}` : ``}/?room=${encodeURIComponent(room)}&confSecurityPass=${encodeURIComponent(inf.confSecurityPass || confSecurityPass)}&advanced=true`);
            ws['roomCurrent'] = room; let dead = false, connected = false, stopCheck = () => { }, serverMsg = ''; conn.ws = ws; conn.lastMessage = now();

            function lost(code) { // queda desta tentativa (close, erro ao conectar, ou ping sem resposta). Só roda uma vez por socket
                if (dead) { return; } dead = true; stopCheck(); try { ws.close(); } catch { }
                failPending(label, `CONEXÃO CAIU`); // quem estava esperando retorno deste servidor recebe erro
                if (fatalCodes.includes(code)) { delete connections[label]; return fail(serverMsg.split(' | ').pop() || `RECUSADO PELO SERVIDOR (${code})`); } // libera o label e NÃO reconecta
                alertConnection('🟡', `(tentando em ${retryDelay}s)`); setTimeout(open, retryDelay * 1000);
            }

            ws.addEventListener('open', () => { // socket aberto, mas o servidor ainda pode recusar: o 1º ping serve de teste (ver PROTOCOLO acima)
                conn.lastMessage = now(); let ping = () => { conn.lastSent = now(); try { ws.send('ping'); } catch { } };
                stopCheck = checkConnection({ 'getLast': () => conn.lastMessage, 'getLastSent': () => conn.lastSent, ping, 'drop': () => lost(), }); ping();
            });
            ws.addEventListener('close', (event) => lost(event.code));
            ws.addEventListener('error', () => { if (ws.readyState !== 1) { lost(); } }); // falha ao conectar: o WebSocket nativo do Node 22 dispara só 'error' (sem 'close'), então tratamos aqui também; 'lost' é idempotente

            ws.addEventListener('message', async (event) => {
                if (dead) { return; } conn.lastMessage = now(); let text = String(event.data);
                if (text === 'pong') { if (!connected) { connected = true; alertConnection('🟢'); resolve(); } return; } // 1º pong = servidor aceitou
                let frame; try { frame = JSON.parse(text); } catch { return; } let { messageId, replyTo, ...objRet } = frame; let key = messageId ?? (replyTo && `reply:${replyTo}`);

                if (key) { resolvePending(label, key, objRet); return; } // retorno de um envio meu (ou confirmação da minha resposta)
                if (!objRet.res) { serverMsg = String(objRet.msg ?? ''); return; } // frame do servidor sem 'res' = motivo da recusa (o close 4400/4401 vem logo depois)

                // mensagem de outro cliente: guarda por qual servidor chegou (para o messageSend responder pelo mesmo caminho)
                let res = objRet.res; res.roomCurrent = ws['roomCurrent']; if (res.maxAwait > 0) { origin[res.messageId] = label; setTimeout(() => delete origin[res.messageId], (res.maxAwait + 1) * 1000); }
                try { await dispatchMessage({ 'obj': objRet, label, }); } catch (catchErr) { alertConnection('⚠️', `[dispatchMessage erro] | ${String(catchErr)}`); }
            });
        })();
    });
}
