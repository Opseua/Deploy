// src\FLY_IO\src\Connection\clientRun.js

await import('./_lastest/clientCreate.js');

async function clientRun() {

    let client_ = clientCreate({
        'identification': isChrome ? 'CHROME' : `NODE_${process.env.PROMPT ? 'CMD' : 'PWS'}`,
        'servers': [
            { 'label': 'LOC', },
            // { 'label': 'WEB', 'host': '149.248.223.192', },
        ],
    }); globalThis['client'] = client_; client.messageReceived = messageReceived;
    await client_.ready; // ESPERAR A CONEXÃO SER FEITA

    async function messageReceived({ obj, objMsg, }) {
        let { label, maxAwait, identification, message, } = objMsg; console.log(`[${label}] <${maxAwait}> (${identification}) |`, message);

        if (!(maxAwait > 0)) {
            console.log(111);
        } else {
            if (!isChrome && !process.env.PROMPT) { return; }
            let result = await messageSend({
                obj,
                'message': 'A resposta é 2!',
            });
            console.log(result, '\n');
        }
    }

    if (!isChrome && !process.env.PROMPT) {
        let result = await messageSend({
            'label': 'FAST', // 'FAST', 'LOC', 'WEB' (OPCIONAL)
            'destination': 'NODE_CMD',
            'maxAwait': 5, // Se não for maior que 0 então não precisa de resposta
            'message': 'Quanto é 1+1?',
        });
        console.log(result);
    }

}

clientRun();


