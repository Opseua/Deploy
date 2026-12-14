// src\_functions\src\scripts\Server\handle.js

/*
 * TODA requisição (HTTP no Cloudflare e no Fly.io | WS legacy/avançado no Fly.io) passa por aqui primeiro. Neutro quanto ao canal: recebe dados, devolve o objeto de retorno.
 * TODAS as validações de ENTRADA ficam aqui (URL, senha, room, tamanho do body, JSON, casca da message, maxAwait). Os servidores só fazem transporte e checam ESTADO (sala existe? messageId pendente?).
 *
 * isHttp (OBRIGATÓRIO): true = HTTP | false = WS
 *   HTTP: o servidor manda { isHttp: true, method, url, getBody, ... } e recebe { status, headers, body }
 *   WS:   o servidor chama o handle em DUAS fases (phase):
 *         'connect' (upgrade) → { isHttp: false, phase: 'connect', url, headers, confSecurityPass, tag } → { ret, msg, code? } (recusa: code 4400 faltou algo | 4401 senha errada) OU { ret: true, res: { room, advanced, type } }
 *         'message' (cada mensagem, padrão) → { isHttp: false, body (texto), bodyBytes, sendToRoom, replyToMessage, tag } → objeto de retorno (a senha já foi validada no 'connect')
 *
 * tag: nome do canal, vira o prefixo do 'msg' dos erros do próprio handle (ex.: 'serverFlyio [WS]: ERRO | MOTIVO'). Erros de dentro do handleMessage usam 'handle' (ex.: 'handle: ERRO | MOTIVO')
 *
 * Tamanho do body: HTTP > bodyBytesMaxHttp | WS > bodyBytesMaxWs → 'BODY MUITO GRANDE' (no WS: '... MANDE POR HTTP'). bodyBytes = bytes do body (o WS passa o raw.length; sem ele o handle mede o texto).
 * body null = o servidor já cortou a leitura por ser grande demais
 *
 * Entrada do handle (mensagem): { method: 'GET'|'POST'|'WS', body (texto), sendToRoom?, replyToMessage?, waitUntil? }
 *   sendToRoom / replyToMessage: SÓ o Fly.io passa (ele é o único que fala com clientes). Sem eles (Cloudflare) → room e messageId são lixo; só 'message' e 'maxAwait' valem
 *
 * body: { room?, messageId?, maxAwait?, message }
 *   COM 'room'                     → envia 'message' ao cliente (usa: room, maxAwait (padrão 0, máximo maxAwaitMax), messageId, message)
 *   SEM 'room' e COM 'messageId'   → é uma RESPOSTA a uma mensagem recebida (usa: messageId, message)
 *   SEM 'room' e SEM 'messageId'   → executa no próprio servidor com runFunction (usa: message, maxAwait (sem ele = espera terminar | 0 = não espera | > 0 = espera até maxAwait segundos))
 *
 * message: { name, retInf?, par } OU { funs: [{ name, retInf?, par }], execMode? }   (execMode 0 = simultâneo (padrão) | 1 = sequencial | 2 = sequencial e para no 1º erro)
 * O handle valida só a CASCA (name, retInf, par, execMode). O que falhou NÃO vai ao destino e volta no lugar certo do array (execMode 2: tudo após a 1ª falha vira IGNORADO).
 * O resto (função existe? etc.) quem valida é o runFunction. O que depende de ESTADO do servidor (sala existe, messageId pendente) quem valida é o sendToRoom / replyToMessage.
 */

import { logConsole, bodyBytesMaxHttp, bodyBytesMaxWs, maxAwaitMax, outRet } from '../../../../Functions/scripts/Server/utilities.js';

// ── REQUISIÇÃO: só faz o PARSE (HTTP e upgrade do WS). Devolve { method, url, headers, params, body } (params = null se a URL for inválida | body: POST = corpo (getBody) | senão URL param 'body') ──
async function objReq({ method, url, headers, } = {}) {
    let params; try { params = url.includes('?') ? urlParams(url) : {}; } catch (catchErr) { params = null; } return { method, url, headers, params, };
}

// ── Tipo de quem conectou, deduzido pelos headers do upgrade (palpite): tem Origin ou parece navegador (inclui extensão do Chrome) → BROWSER | resto → NODE ──
function getType({ headers = {}, } = {}) {
    let origin = headers.origin, user_agent = headers['user-agent']; return origin?.includes(`chrome-extension`) ? 'EXTENSION' : user_agent?.includes(`Mozilla`) ? 'HTML' : user_agent?.includes(`node`) ? 'NODE' : 'OUTRO';
}

// ── PORTA ÚNICA: HTTP (Cloudflare e Fly.io) e WS (Fly.io) ─────────────────────
// HTTP: { isHttp: true, method, url, getBody, confSecurityPass, actions?, tag?, sendToRoom?, replyToMessage?, waitUntil? } → { status, headers, body (texto ou null) }
//   actions: { NOME: ({ tag }) => retorno } (?action=NOME) 
// WS 'connect': { isHttp: false, phase: 'connect', url, headers, confSecurityPass, tag } → { ret, msg, code } (recusa) OU { ret: true, res: { room, advanced, type } }
// WS 'message': { isHttp: false, body, bodyBytes, sendToRoom, replyToMessage, tag } → objeto de retorno
async function handle({ isHttp, phase = 'message', method, url, headers, getBody, actions = {}, tag, confSecurityPassGiven, confSecurityPass, body, bodyBytes, advanced, sendToRoom, replyToMessage, waitUntil, } = {}) {
    let isConnection = !isHttp && phase === 'connect', req = {}, cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': '*', };
    let nameFun = tag; nameFun = 'handle'; let out = (ret) => isHttp ? { 'status': ret.ret ? 200 : 400, 'headers': { ...cors, 'Content-Type': 'application/json', }, 'body': JSON.stringify(ret), } : ret;
    let fail = (p1, code) => { // code (4400/4401): só 'connect' do WS
        let ret = setRetRun({ p1, nameFun, }); let obj = out({ 'ret': ret.ret, 'msg': ret.msg, ...(ret.res !== undefined && { 'res': ret.res, }), }); return (isConnection && code !== undefined) ? { ...obj, code, } : obj;
    };
    try {
        if (isHttp || isConnection) { // HTTP e upgrade do WS: parse da URL + SECURITY PASS (no 'message' do WS a senha já foi validada no 'connect')
            req = await objReq({ method, url, headers, 'getBody': isHttp ? getBody : undefined, });
            if (isHttp && (req.method === 'OPTIONS' || req.url.includes('favicon.ico'))) { return { 'status': 204, 'headers': cors, 'body': null, }; } if (!req.params) { return fail(`URL INVÁLIDA`, 4400); }
            confSecurityPassGiven = req.params.confSecurityPass; if (!confSecurityPassGiven) { return fail(`INFORMAR 'confSecurityPass'`, 4400); }
            if (confSecurityPassGiven !== confSecurityPass) { return fail(`'confSecurityPass' INCORRETO`, 4401); } // SECURITY PASS (vale para tudo, inclusive action). Vem ANTES da sala: não revela nada a quem não tem a senha
        }
        if (isConnection) { // WS: pega a sala e o modo
            let room = req.params.room; if (!room) { return fail(`INFORMAR 'room'`, 4400); } return { 'ret': true, 'res': { room, 'advanced': req.params.advanced === 'true', 'type': getType({ 'headers': req.headers, }), }, };
        }  // ACTION (?action=NOME): o body é ignorado
        if (isHttp && req.params.action) { if (!Object.hasOwn(actions, req.params.action)) { return fail(`action INVÁLIDA '${req.params.action}'`); } return out(actions[req.params.action]({ tag, })); }
        if (isHttp) { body = (req.method === 'POST' && getBody) ? await getBody() : req.params.body; } // só lê o body depois da senha (e não lê em ?action=, que ignora o body)

        // TAMANHO DO BODY (HTTP e WS 'message'). body = null: o servidor já cortou a leitura por ser grande demais
        let bytes = bodyBytes ?? (getTypeof(body) !== 'string' ? 0 : body.length * 3 <= bodyBytesMaxHttp ? body.length : new TextEncoder().encode(body).length); // só codifica se puder passar do limite
        if (body === null || bytes > (isHttp ? bodyBytesMaxHttp : bodyBytesMaxWs)) { return fail(isHttp ? `BODY MUITO GRANDE` : `BODY MUITO GRANDE MANDE POR HTTP`); }

        // legacy (HTTP ou WS não avançado) = formato curto
        let ret = await handleMessage({ 'method': isHttp ? method : 'WS', body, sendToRoom, replyToMessage, waitUntil, }); return out(isHttp || !advanced ? outRet({ 'obj': ret, }) : ret);
    } catch (catchErr) { if (!isHttp) { throw catchErr; } logConsole(`⚠️ [${tag}] | ${String(catchErr?.stack ?? catchErr)}`); return fail(`ERRO INTERNO`); } // WS: o erro sobe para o catch do servidor, como antes
}

// ── MENSAGEM: valida o body e decide enviar / responder / executar aqui (antigo corpo do handle, sem a senha) ──
async function handleMessage({ method, body, sendToRoom, replyToMessage, waitUntil, } = {}) {
    let nameFun = `handle`; let echo = {}; let fail = (p1) => fin(setRetRun({ p1, nameFun, }));
    let fin = (ret) => { let res = Object.keys(echo).length ? { ...echo, ...ret.res, } : ret.res; return { 'ret': ret.ret, 'msg': ret.msg, ...(res !== undefined && { res, }), }; };
    let rulesFun = { 'keepOnly': true, 'keys': { 'name': { 'required': true, 'types': ['string',], }, 'retInf': { 'types': ['boolean',], 'default': true, }, 'par': { 'required': true, 'types': ['object', 'array',], }, }, };

    // VALIDAÇÕES GERAIS
    if (!['GET', 'POST', 'WS',].includes(method)) { return fail(`MÉTODOS ACEITOS: [GET, POST]`); } if (getTypeof(body) !== 'string' || body.trim() === '') { return fail(`BODY VAZIO OU INEXISTENTE`); }
    try { body = JSON.parse(body); } catch (catchErr) { return fail(`BODY NÃO É UM JSON VÁLIDO`); } if (getTypeof(body) !== 'object') { return fail(`BODY DEVE SER {'room','messageId','maxAwait','message'}`); }

    // CAMINHO: 'send' (para um cliente) | 'reply' (resposta a um cliente) | 'local' (executa aqui)
    let { room, messageId, maxAwait, message, } = body; let canForward = getTypeof(sendToRoom) === 'function' && getTypeof(replyToMessage) === 'function';
    let path = !canForward ? 'local' : room !== undefined ? 'send' : messageId !== undefined ? 'reply' : 'local';

    if (path !== 'local') { // o remetente reconhece a resposta até em erros de validação
        if (getTypeof(messageId) !== 'string' && messageId !== undefined || messageId === '') { return fail(`'messageId' DEVE SER STRING`); } if (messageId) { echo = path === 'send' ? { messageId, } : { 'replyTo': messageId, }; }
    }

    // VALIDAR O BODY (por caminho). 'keepOnly' descarta as chaves que não valem para o caminho (ex.: room/messageId no Cloudflare)
    let rulesBody = {
        'local': { 'keepOnly': true, 'keys': { 'message': { 'required': true, 'types': ['object',], }, 'maxAwait': { 'types': ['number',], }, }, }, 'send': {
            'keepOnly': true, 'keys': {
                'room': { 'required': true, 'types': ['string',], }, 'messageId': { 'types': ['string',], }, 'maxAwait': { 'types': ['number',], 'default': 0, }, 'message': { 'required': true, 'types': ['object',], },
            },
        }, 'reply': { 'keepOnly': true, 'keys': { 'messageId': { 'required': true, 'types': ['string',], }, 'message': { 'required': true, }, }, },
    }; let retBody = validatePar({ 'par': body, 'rules': rulesBody[path], nameFun, }); if (!retBody.ret) { return fin(retBody); } ({ room, messageId, maxAwait, message, } = retBody.res); let xxx = `'maxAwait' ACIMA DO MÁXIMO`;
    if (path === 'reply') { return fin(await replyToMessage({ messageId, message, })); } if (path === 'send' && (getTypeof(room) !== 'string' || room === '')) { return fail(`'room' DEVE SER STRING`); }
    if (maxAwait !== undefined) { if (getTypeof(maxAwait) !== 'number' || !(maxAwait >= 0)) { return fail(`'maxAwait' DEVE SER >= 0`); } if (maxAwait > maxAwaitMax) { return fail(`${xxx} (${maxAwaitMax}s)`); } }

    // MESSAGE: CHECAR OBJETO
    if (getTypeof(message) !== 'object') { return fail(`'message' DEVE SER {'name','par'} OU {'funs': [{'name','par'}]}`); } let isArr = getTypeof(message.funs) === 'array'; let list = isArr ? message.funs : [message,];
    if (list.length === 0) { return fail(`INFORMAR AO MENOS UMA FUNÇÃO`); } let execMode = message.execMode ?? 0; if (![0, 1, 2,].includes(execMode)) { return fail(`'execMode' DEVE SER 0, 1 OU 2`); }

    // VALIDAR A CASCA DE CADA FUNÇÃO: errs[idx] = o que NÃO vai ao destino | sent = o que vai (com o idx original)
    let errs = [], sent = [], blocked = false; list.forEach((value, idx) => {
        let name = value?.name || '???'; if (blocked) { errs[idx] = { idx, ...setRetRun({ 'p1': `IGNORADO`, 'nameFun': name, }), }; return; }
        let retValidatePar = validatePar({ 'par': value || {}, 'rules': rulesFun, 'nameFun': name, }); if (!retValidatePar.ret) { errs[idx] = { idx, ...retValidatePar, }; if (execMode === 2) { blocked = true; } return; }
        sent.push({ idx, 'fun': { name, 'retInf': retValidatePar.res.retInf, 'par': retValidatePar.res.par, }, });
    });

    // ENCAIXA o retorno do destino (só das que foram) no lugar original, junto com as que falharam aqui
    let merge = (retPart) => { // formato inesperado (ex.: resposta do Postman): repassa como está
        if (!isArr || !errs.length) { return retPart; } let res = retPart?.res; if (getTypeof(res) !== 'array' || res.length !== sent.length) { return retPart; } let full = new Array(list.length);
        errs.forEach((e, idx) => { full[idx] = e; }); sent.forEach(({ idx, }, k) => { full[idx] = { ...res[k], idx, }; }); return setRetRun({ 'p1': { 'ret': full.every((r) => r.ret), 'res': full, }, nameFun, 'retRes': true, });
    };

    // NADA PASSOU NA CASCA → não executa/envia nada
    if (sent.length === 0) { if (!isArr) { let ret = errs[0]; delete ret.idx; return fin(ret); } return fin(setRetRun({ 'p1': { 'ret': false, 'res': errs, }, nameFun, 'retRes': true, })); }
    let messageOut = isArr ? { 'funs': sent.map((s) => s.fun), execMode, } : sent[0].fun;

    // ENVIAR PARA O CLIENTE (resolve quando o cliente responde, no timeout, ou na hora se maxAwait = 0)
    if (path === 'send') {
        let ret = await sendToRoom({ room, maxAwait, messageId, 'message': messageOut, }); if (ret?.ret && ret.res?.message !== undefined) { ret = { ...ret, 'res': { ...ret.res, 'message': merge(ret.res.message), }, }; }
        return fin(ret);
    }

    // EXECUTAR NO PRÓPRIO SERVIDOR: sem maxAwait → espera terminar | 0 → não espera (EXECUÇÃO SOLICITADA) | > 0 → espera até maxAwait segundos
    let p = runFunction(messageOut, { waitUntil, }).then(merge); p.catch(() => { }); if (maxAwait === undefined) { return fin(await p); } if (getTypeof(waitUntil) === 'function') { waitUntil(p); }
    if (maxAwait === 0) { return fin(setRetRun({ 'p1': `EXECUÇÃO SOLICITADA`, 'p2': { 'ret': true, }, nameFun, })); }
    let timer, late = new Promise((resolve) => { timer = setTimeout(() => resolve(setRetRun({ 'p1': `EXECUÇÃO NÃO CONCLUIU A TEMPO`, nameFun, })), maxAwait * 1000); });
    let ret = await Promise.race([p, late,]); clearTimeout(timer); return fin(ret);
}

globalThis['handle'] = handle;


