// src\FLY_IO\src\server.js

/* eslint-disable custom/regraA */

import os from 'os'; import { spawn } from 'child_process'; import { chmodSync, existsSync } from 'fs'; import { Socket } from 'net'; let currentLocal = import.meta.url;

let engName = os.platform()?.startsWith('win') ? 'WINDOWS' : 'LINUX'; let _loadedScripts = new Set(), fileWindows; if (engName === 'WINDOWS') { fileWindows = process.env.fileWindows.replaceAll('\\', '/'); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Inicia um executável
function startBin({ label, win, linux, args = [], }) {
    let bin = engName === 'WINDOWS' ? win : linux; if (engName === 'LINUX' && existsSync(linux)) { chmodSync(linux, 0o755); } let proc = spawn(bin, args, { 'stdio': 'inherit', });
    proc.on('exit', (code) => { console.error(`[${label}] saiu com código ${code}`); process.exit(code); }); console.log(`[${label}] iniciado\n`); return proc;
}

// ── Importa um script JS
async function startScript({ label, path, }) {
    try { await import(path); _loadedScripts.add(label); console.log(`[${label}] iniciado\n`); } catch (catchErr) { console.error(`[${label}] erro:`, catchErr.message); process.exit(1); }
}

// ── Checa se processo está rodando
async function isProcessRunning(name) {
    if (engName === 'WINDOWS') {
        return new Promise((resolve) => {
            let proc = spawn('cmd', ['/c', 'tasklist',], { 'stdio': ['ignore', 'pipe', 'ignore',], }); let out = ''; proc.stdout.on('data', (d) => out += d.toString());
            proc.on('exit', () => resolve(out.toLowerCase().includes(name.toLowerCase())));
        });
    } let { readdir, readFile, } = await import('fs/promises'); try {
        let pids = await readdir('/proc');
        for (let pid of pids) { if (!/^\d+$/.test(pid)) { continue; } try { let cmd = await readFile(`/proc/${pid}/cmdline`, 'utf8'); if (cmd.toLowerCase().includes(name.toLowerCase())) { return true; } } catch { } }
    } catch { } return false;
}

// ── Checa se porta está em uso
function isPortOpen(port) {
    return new Promise((resolve) => {
        let s = new Socket(); s.setTimeout(1000); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => { s.destroy(); resolve(false); });
        s.once('timeout', () => { s.destroy(); resolve(false); }); s.connect(port, '127.0.0.1');
    });
}

// ── Aguarda tudo e notifica
async function waitAndNotify({ executables = [], ports = [], scripts = [], }) {
    console.log('[notify] aguardando serviços...'); while (true) {
        await new Promise(r => setTimeout(r, 3000)); let execChecks = await Promise.all(executables.map(isProcessRunning)); let portChecks = await Promise.all(ports.map(isPortOpen));
        let scriptChecks = scripts.map(s => _loadedScripts.has(s)); console.log('[notify]', JSON.stringify({
            'executables': Object.fromEntries(executables.map((e, i) => [e, execChecks[i],])), 'ports': Object.fromEntries(ports.map((p, i) => [p, portChecks[i],])),
            'scripts': Object.fromEntries(scripts.map((s, i) => [s, scriptChecks[i],])),
        })); if (execChecks.every(Boolean) && portChecks.every(Boolean) && scriptChecks.every(Boolean)) {
            if (engName === 'LINUX') { fetch(`https://ntfy.sh/${process.env.NTFY_CHANNEL}/publish?title=✅ Deploy&message=${engName}`).catch(() => { }); } console.log('[notify] ✅ TUDO PRONTO'); break;
        }
    }
}

// ########################### EXECUTÁVEIS
import { fileURLToPath } from 'url'; let syncthingZOutros = `${fileWindows}/PORTABLE-Syncthing/z_OUTROS`, zOutros = fileURLToPath(new URL('./z_OUTROS', currentLocal)).replaceAll('\\', '/').replace(/^[a-z]:/, m => m.toUpperCase());
startBin({
    'linux': `${zOutros}/PORTABLE-frp/frps`, 'args': ['-c', `${zOutros}/PORTABLE-frp/frps.toml`,], 'label': 'frps', 'win': `${syncthingZOutros}/PORTABLE-frp/frps.exe`,
});
await sleep(1500); startBin({
    'linux': `${zOutros}/PORTABLE-frp/frpc`, 'args': ['-c', `${zOutros}/PORTABLE-frp/frpc.toml`,], 'label': 'frpc', 'win': `${syncthingZOutros}/PORTABLE-frp/frpc.exe`,
});

// ########################### SCRIPTS
startScript({ 'label': 'Server', 'path': './Server/server.js', });
startScript({ 'label': 'Stun', 'path': './Stun/server.js', });

// ########################### NOTIFY
waitAndNotify({
    // 'ports': [
    //     999
    // ],
    'executables': [
        'frps',
    ],
    'scripts': [
        'Server',
        'Stun',
    ],
});


