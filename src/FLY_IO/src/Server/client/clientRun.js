// src\FLY_IO\src\Ws\client\clientRun.js

import { clientConnect, messageSend, messageReceived } from './client.js';

let clientIndex = 0; let isPs = process.env.PROMPT;

async function runClientA(clientIndex) {
    // FAZER A CONEXÃO
    let infClientConnect = [
        { 'label': `LOC_${clientIndex}`, 'room': `CLIENT_${clientIndex}`, 'host': 'ws.opseua.workers.dev', 'port': false, }, // OBRIGATÓRIO: label, room e host (host só é opcional no 'LOC', cujo padrão é '127.0.0.1')
        // { 'label': 'WEB', 'room': 'NODE', 'host': '5.161.52.5', 'port': '5489', 'confSecurityPass': 'SENHA_AQUI', }, // 'port' e 'confSecurityPass' são opcionais (senão usa o padrão do client.js)
    ];
    await clientConnect(infClientConnect); // sem 'await' o código segue sem esperar os servidores conectarem

    messageReceived(async ({ obj, label, }) => {
        // AQUI VOCÊ VÊ AS MENSAGENS RECEBIDAS
        let { messageId, maxAwait, message, roomCurrent, roomOrigin, } = obj.res;

        console.log(clientIndex, `NOVA MENSAGEM → [${label}] <${maxAwait}> {${roomOrigin} → ${roomCurrent}} |`, message);

        if (!(maxAwait > 0)) {
            // PRECISA DE RESPOSTA: NÃO
            // console.log(clientIndex, `NOVA MENSAGEM → [${label}] <${maxAwait}> {${roomOrigin} → ${roomCurrent}} |`, message);

        } else {
            // PRECISA DE RESPOSTA: SIM
            // return;
            let retMessageSend, infMessageSend = {
                messageId,
                'message': 'A resposta é 2!', // OBRIGATÓRIO!
            };
            retMessageSend = await messageSend(infMessageSend); console.log(clientIndex, retMessageSend);

            infMessageSend = {
                'label': `LOC_${clientIndex}`, // OBRIGATÓRIO! (qual servidor)
                'room': `${roomOrigin}`, // OBRIGATÓRIO! (qual sala dentro desse servidor)
                'message': 'Obrigado pela resposta!', // OBRIGATÓRIO!
            };
            retMessageSend = await messageSend(infMessageSend); console.log(clientIndex, retMessageSend);

        }
    });

}
clientIndex++; if (isPs) { runClientA(clientIndex); }





async function runClientB(clientIndex) {
    // FAZER A CONEXÃO
    let infClientConnect = [
        // { 'label': `LOC_${clientIndex}`, 'room': `CLIENT_${clientIndex}`, 'host': '127.0.0.1', }, // OBRIGATÓRIO: label, room e host (host só é opcional no 'LOC', cujo padrão é '127.0.0.1')
        { 'label': `LOC_${clientIndex}`, 'room': `CLIENT_${clientIndex}`, 'host': 'ws.opseua.workers.dev', 'port': false, },
    ];
    await clientConnect(infClientConnect); // sem 'await' o código segue sem esperar os servidores conectarem

    messageReceived(async ({ obj, label, }) => {
        // AQUI VOCÊ VÊ AS MENSAGENS RECEBIDAS
        let { maxAwait, message, roomCurrent, roomOrigin, } = obj.res;

        console.log(clientIndex, `NOVA MENSAGEM → [${label}] <${maxAwait}> {${roomOrigin} → ${roomCurrent}} |`, message);

        if (!(maxAwait > 0)) {
            // PRECISA DE RESPOSTA: NÃO
            // console.log(clientIndex, `NOVA MENSAGEM → [${label}] <${maxAwait}> {${roomOrigin} → ${roomCurrent}} |`, message);

        } else {
            // PRECISA DE RESPOSTA: SIM

        }
    });

    // ENVIAR MENSAGEM
    let retMessageSend, infMessageSend = {
        'label': `LOC_${clientIndex}`, // OBRIGATÓRIO! (qual servidor)
        'room': `CLIENT_${clientIndex - 1}`, // OBRIGATÓRIO! (qual sala dentro desse servidor)
        'maxAwait': 5,
        'message': 'Quanto é 1+1?', // OBRIGATÓRIO!
    };
    retMessageSend = await messageSend(infMessageSend); console.log(clientIndex, retMessageSend);

}
clientIndex++; if (!isPs) { setTimeout(() => { runClientB(clientIndex); }, (1000)); }
