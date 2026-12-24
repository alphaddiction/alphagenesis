"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const fs = __importStar(require("fs"));
const http = __importStar(require("http"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
function readRuntimeInfo() {
    const candidates = [];
    if (process.env.LOCALAPPDATA) {
        candidates.push(path.join(process.env.LOCALAPPDATA, 'AlphaGenesis', 'vscode-mcp-runtime.json'));
    }
    candidates.push(path.join(os.homedir(), '.alpha-genesis', 'vscode-mcp-runtime.json'));
    for (const filePath of candidates) {
        try {
            if (!fs.existsSync(filePath))
                continue;
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (parsed?.url && parsed?.token) {
                return { url: String(parsed.url), token: String(parsed.token) };
            }
        }
        catch { }
    }
    return null;
}
function postJsonRpc(url, token, bodyText) {
    const parsed = new URL(url);
    return new Promise((resolve, reject) => {
        const req = http.request({
            protocol: parsed.protocol,
            hostname: parsed.hostname,
            port: Number(parsed.port || 80),
            path: parsed.pathname || '/mcp',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                'Content-Length': String(Buffer.byteLength(bodyText, 'utf8'))
            }
        }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
            res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        });
        req.on('error', reject);
        req.write(bodyText);
        req.end();
    });
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let idx = buffer.indexOf('\n');
    while (idx >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) {
            void (async () => {
                try {
                    const parsed = JSON.parse(line);
                    const runtime = readRuntimeInfo();
                    if (!runtime) {
                        if (parsed?.id !== undefined) {
                            process.stdout.write(`${JSON.stringify({
                                jsonrpc: '2.0',
                                id: parsed.id,
                                error: { code: -32001, message: 'VS Code MCP Bridge no está activo en este momento.' }
                            })}\n`);
                        }
                        return;
                    }
                    const reply = await postJsonRpc(runtime.url, runtime.token, line);
                    if (reply.trim()) {
                        process.stdout.write(`${reply.trim()}\n`);
                    }
                }
                catch (err) {
                    process.stderr.write(`MCP stdio relay error: ${err?.message || 'error'}\n`);
                }
            })();
        }
        idx = buffer.indexOf('\n');
    }
});
