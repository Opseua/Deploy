// src\_functions\src\scripts\handleServer.js

async function handleServer({ method, url, /* headers, */ getBody, waitUntil, } = {}) {
    let ret = { 'ret': false, }, nameFun = `SERVER`; function setRet(p1, p2) { ret = setRetRun({ p1, p2, nameFun, 'retRes': true, }); return ret; }
    function retRes(ret) { return { 'status': ret.ret ? 200 : 400, 'headers': { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', }, 'body': JSON.stringify(ret), }; }

    if (method === 'OPTIONS') { return { 'status': 204, 'headers': { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': '*', }, 'body': '', }; }
    if (url.includes('favicon.ico')) { return { 'status': 204, 'headers': {}, 'body': '', }; } if (method !== 'POST') { ret = setRet(`MÉTODOS ACEITOS: [POST]`); return retRes(ret); }

    // BODY: PROCESSAR R IDENTIFICAR O FORMATO
    let body = ''; try { body = await getBody(); } catch (e) { } if (!body || body.trim() === '') { ret = setRet(`BODY VAZIO OU INEXISTENTE`); return retRes(ret); } try { body = JSON.parse(body); }
    catch (e) { ret = setRet(`BODY NÃO É UM JSON VÁLIDO`); return retRes(ret); } if (getTypeof(body) !== 'object') { ret = setRet(`BODY DEVE SER {'name','par'} OU {'funs': [{'name','par'}]}`); return retRes(ret); }

    // BODY: CHECAR OBJETO
    let isArr = getTypeof(body.funs) === 'array'; let list = isArr ? body.funs : [body,]; if (list.length === 0) { ret = setRet(`INFORMAR AO MENOS UMA FUNÇÃO`); return retRes(ret); }

    // BODY ERA ARRAY → { ret, msg, res: [...] } | BODY ERA OBEJTO → retorno da função direto
    let finish = (arr) => { if (isArr) { ret = setRet({ 'ret': arr.every((r) => r.ret), 'res': arr, }); } else { ret = arr[0]; delete ret.idx; } return retRes(ret); };

    // VALIDAR A 'CASCA' DE TODAS AS FUNÇÕES (ANTES DE EXECUTAR QUALQUER UMA)
    let rulesFun = {
        'keepOnly': true,
        'keys': {
            'name': { 'required': true, 'types': ['string',], },
            'retInf': { 'types': ['boolean',], 'default': true, },
            'par': { 'required': true, 'types': ['object', 'array',], },
        },
    };
    let checked = list.map((value, idx) => {
        value = value || {}; let name = value.name || 'XXX', err = null, fun, retInf, par;
        let retValidadePar = validatePar({ 'par': value, 'rules': rulesFun, 'nameFun': name, });
        if (!retValidadePar.ret) { err = retValidadePar; } else {
            ({ retInf, par, } = retValidadePar.res); fun = globalThis[name];
            if (getTypeof(fun) !== 'function') { err = setRetRun({ 'p1': `FUNÇÃO NÃO ENCONTRADA '${name}'`, 'nameFun': name, }); }
        }
        return { idx, name, fun, retInf, par, err, };
    });

    // ALGUMA COM ERRO → NÃO EXECUTA NADA (as válidas voltam como IGNORADO)
    if (checked.some((c) => c.err)) {
        return finish(checked.map((c) => ({ 'idx': c.idx, ...(c.err || setRetRun({ 'p1': `IGNORADO`, 'nameFun': c.name, })), })));
    }

    // EXECUTAR
    let runOne = async ({ idx, name, fun, retInf, par, }) => {
        let retFun;
        try {
            if (retInf) {
                // ESPERAR RETORNO: SIM
                retFun = await fun(par);
            } else {
                // ESPERAR RETORNO: NÃO
                let p = (async () => fun(par))().catch(() => { }); if (getTypeof(waitUntil) === 'function') { waitUntil(p); } retFun = setRetRun({ 'p2': { 'ret': true, }, 'nameFun': name, });
            }
        } catch (e) { retFun = setRetRun({ 'p1': `${e}`, 'nameFun': name, }); }
        return { idx, ...retFun, };
    };

    let arr = [];
    if (body.promiseAll) {
        await Promise.all(checked.map(async (c) => { arr.push(await runOne(c)); }));
    } else {
        for (let c of checked) { arr[c.idx] = await runOne(c); }
    }

    return finish(arr);
}

globalThis['handleServer'] = handleServer;


