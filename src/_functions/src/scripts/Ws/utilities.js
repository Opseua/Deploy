// src\_functions\src\scripts\Ws\utilities.js

export let checkConnectionDelay = 10; export let checkConnectionSleep = 2; export let now = () => Math.trunc(Date.now() / 1000);
export let bodyBytesMaxWs = 500 * 1024; // limite do WebSocket (500KB): bytes do frame inteiro. Igual ou maior → o messageSend manda por HTTP POST (e o servidor recusa se chegar por WS)
export let bodyBytesMaxHttp = 50 * 1024 * 1024; // limite do body do HTTP (50MB)
export let maxAwaitMax = 300; // maior maxAwait aceito pelo servidor, em segundos (5 minutos)
export let portWsHttp = 5555;
export let getServerDelay = ({ advanced, }) => advanced ? checkConnectionDelay * 2 : 60 * 60; // segundos de silêncio até o SERVIDOR (Fly.io e Cloudflare) derrubar o cliente: avançado 2x o delay (ele manda 'ping') | legacy 1h

export function setRet({ ret, tag, msg, res, }) {
    ret = !!ret; return { ret, 'msg': `${tag}: ${ret ? 'OK' : 'ERRO'}${msg ? ` | ${msg}` : ''}`, ...(res !== undefined && { res, }), };
}

// Data/hora LOCAL do computador. full: true → 'DD/MM/YYYY HH:MM:SS.mmm' | full: false → 'HH:MM:SS'
export function formatDate({ date = new Date(), full = true, } = {}) {
    let p = (n, size = 2) => String(n).padStart(size, '0'); let hour = `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
    return full ? `${p(date.getDate())}/${p(date.getMonth() + 1)}/${date.getFullYear()} ${hour}.${p(date.getMilliseconds(), 3)}` : hour;
}

// Gera o 'messageId' no formato 'YYYY_MM_DD-HH.MM.SS.SSS-<label>' (horário UTC).
// - Cliente AVANÇADO: usa o 'label' do servidor pelo qual está enviando (ex.: '2026_12_06-14.03.22.123-WEB').
// - Servidor: usa 'LEGACY_HTTP' (POST) ou 'LEGACY_WS' (cliente legacy que não mandou id).
// OBS: o id só precisa ser único; ninguém deve extrair informação de dentro dele.
export function genMessageId(label) {
    let d = new Date(); let p = (n, size = 2) => String(n).padStart(size, '0');
    return `${d.getUTCFullYear()}_${p(d.getUTCMonth() + 1)}_${p(d.getUTCDate())}-${p(d.getUTCHours())}.${p(d.getUTCMinutes())}.${p(d.getUTCSeconds())}.${p(d.getUTCMilliseconds(), 3)}-${label}`;
}

/*
 * Checagem de inatividade genérica (a MESMA função no cliente, no Fly.io e na Cloudflare: todos são processos que ficam na memória, então o setTimeout funciona).
 *   getLast     → instante da ÚLTIMA coisa RECEBIDA
 *   getLastSent → (opcional) instante do ÚLTIMO envio. Se passar 'delay' sem enviar nada, manda 'ping' só para o outro lado saber que estou vivo
 *   ping        → (opcional) sem ele, ao passar 'delay' sem receber nada o 'drop' é chamado direto (é o caso do servidor)
 *   drop        → chamado quando a conexão é considerada morta
 * Com 'ping': se passar 'delay' sem RECEBER nada, manda ping, espera 'sleep' segundos e, se continuar mudo, chama drop.
 * SERVIDOR (sem 'ping' e sem 'getLastSent'): passou 'delay' sem receber nada → chama 'drop' direto (o servidor nunca manda ping; quem mantém a conexão viva é o cliente).
 * Retorna a função que para a checagem.
 */
export function checkConnection({ getLast, getLastSent, delay = checkConnectionDelay, sleep = checkConnectionSleep, ping, drop, }) {
    let timer; let idle = (get) => now() - get();
    function check() {
        if (idle(getLast) >= delay) {
            if (!ping) { return drop(); }
            ping(); timer = setTimeout(() => { if (idle(getLast) >= delay) { drop(); } else { check(); } }, sleep * 1000); return;
        }
        if (getLastSent && idle(getLastSent) >= delay) { ping(); } // só enviei pouco: o ping avisa que estou vivo (o próprio ping atualiza o lastSent)
        timer = setTimeout(check, Math.min(delay - idle(getLast), getLastSent ? delay - idle(getLastSent) : Infinity) * 1000);
    }
    timer = setTimeout(check, delay * 1000); return () => clearTimeout(timer);
}