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
exports.isTypeScriptFilePath = isTypeScriptFilePath;
exports.findNearestTsconfig = findNearestTsconfig;
exports.findLocalTscBinPath = findLocalTscBinPath;
exports.parseTscCompilerOutput = parseTscCompilerOutput;
exports.executeSafeTscTypecheck = executeSafeTscTypecheck;
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
function isTypeScriptFilePath(filePath) {
    return /\.(?:ts|tsx|mts|cts)$/i.test(String(filePath || '').trim());
}
function isWithinAnyBoundary(candidateDir, boundaries) {
    if (!boundaries || boundaries.length === 0)
        return true;
    const normCand = process.platform === 'win32' ? candidateDir.toLowerCase() : candidateDir;
    return boundaries.some((b) => {
        const cleanB = (process.platform === 'win32' ? path.resolve(b).toLowerCase() : path.resolve(b)).replace(/[\\/]+$/, '');
        return normCand === cleanB || normCand.startsWith(cleanB + path.sep);
    });
}
function findNearestTsconfig(targetFilePath, boundaryRoots = []) {
    const cleanFile = path.resolve(String(targetFilePath || '').trim());
    const normalizedBoundaries = (boundaryRoots || []).map((b) => {
        try {
            return fs.existsSync(b) ? fs.realpathSync(b) : path.resolve(b);
        }
        catch {
            return path.resolve(b);
        }
    });
    let cursor = fs.existsSync(cleanFile) && fs.statSync(cleanFile).isDirectory()
        ? cleanFile
        : path.dirname(cleanFile);
    for (let depth = 0; depth < 20; depth++) {
        if (normalizedBoundaries.length > 0 && !isWithinAnyBoundary(cursor, normalizedBoundaries)) {
            break;
        }
        if (path.basename(cursor).toLowerCase() === 'node_modules') {
            const up = path.dirname(cursor);
            if (up === cursor)
                break;
            cursor = up;
            continue;
        }
        const candidate = path.join(cursor, 'tsconfig.json');
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return candidate;
        }
        const parent = path.dirname(cursor);
        if (parent === cursor)
            break;
        cursor = parent;
    }
    for (const root of normalizedBoundaries) {
        const rootCandidate = path.join(root, 'tsconfig.json');
        if (fs.existsSync(rootCandidate) && fs.statSync(rootCandidate).isFile()) {
            return rootCandidate;
        }
    }
    return null;
}
function findLocalTscBinPath(tsconfigDir, boundaryRoots = []) {
    const candidates = [];
    let cursor = path.resolve(tsconfigDir);
    for (let depth = 0; depth < 12; depth++) {
        candidates.push(path.join(cursor, 'node_modules', 'typescript', 'bin', 'tsc'));
        const parent = path.dirname(cursor);
        if (parent === cursor)
            break;
        cursor = parent;
    }
    for (const root of boundaryRoots || []) {
        candidates.push(path.join(path.resolve(root), 'node_modules', 'typescript', 'bin', 'tsc'));
    }
    for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return candidate;
        }
    }
    return null;
}
function parseTscCompilerOutput(rawOutput, tsconfigDir, maxItems = 25) {
    const lines = String(rawOutput || '')
        .replace(/\r\n/g, '\n')
        .split('\n');
    const parsed = [];
    const diagRe = /^(.+?)\((\d+),(\d+)\):\s+(?:error|warning)\s+(TS\d+):\s*(.+)$/i;
    for (const line of lines) {
        const match = diagRe.exec(line.trim());
        if (!match)
            continue;
        const rawFile = match[1].trim();
        const resolvedFile = path.isAbsolute(rawFile)
            ? path.resolve(rawFile)
            : path.resolve(tsconfigDir, rawFile);
        parsed.push({
            filePath: resolvedFile,
            line: Math.max(1, Number(match[2]) || 1),
            column: Math.max(1, Number(match[3]) || 1),
            severity: 'error',
            source: 'tsc',
            message: `${match[4]}: ${match[5].trim()}`
        });
    }
    return {
        totalCount: parsed.length,
        items: parsed.slice(0, Math.max(1, maxItems))
    };
}
async function executeSafeTscTypecheck(opts) {
    const startedAt = Date.now();
    const skip = (skippedReason) => ({
        ran: false,
        ok: true,
        skippedReason,
        errorCount: 0,
        errors: [],
        durationMs: Date.now() - startedAt
    });
    if (opts.explicitlyRequested === false) {
        return skip('disabled_by_caller');
    }
    const shouldRun = opts.explicitlyRequested === true || opts.settingEnabled === true;
    if (!shouldRun) {
        return skip('auto_typecheck_disabled');
    }
    const isTsFile = isTypeScriptFilePath(opts.canonicalPath);
    if (!isTsFile && opts.explicitlyRequested !== true) {
        return skip('not_typescript_file');
    }
    if (!opts.saveAfterEdit) {
        return skip('unsaved_buffer_uses_live_diagnostics');
    }
    const tsconfigPath = findNearestTsconfig(opts.canonicalPath, opts.workspaceFolders);
    if (!tsconfigPath) {
        return skip('tsconfig_not_found');
    }
    const tsconfigDir = path.dirname(tsconfigPath);
    const tscBin = findLocalTscBinPath(tsconfigDir, opts.workspaceFolders);
    if (!tscBin) {
        return skip('tsc_binary_not_found');
    }
    const args = [tscBin, '--noEmit', '-p', tsconfigPath, '--pretty', 'false'];
    const commandText = `node ${tscBin} --noEmit -p ${tsconfigPath}`;
    const env = process.versions && process.versions.electron
        ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
        : process.env;
    return await new Promise((resolve) => {
        (0, child_process_1.execFile)(process.execPath, args, {
            cwd: tsconfigDir,
            env,
            timeout: opts.timeoutMs ?? 45000,
            maxBuffer: 4 * 1024 * 1024,
            windowsHide: true,
            shell: false
        }, (error, stdout, stderr) => {
            const combined = `${String(stdout || '')}\n${String(stderr || '')}`.trim();
            const parsed = parseTscCompilerOutput(combined, tsconfigDir, opts.maxItems ?? 25);
            const exitOk = !error;
            const durationMs = Date.now() - startedAt;
            if (!exitOk && parsed.totalCount === 0 && combined) {
                resolve({
                    ran: true,
                    ok: false,
                    tsconfigPath,
                    errorCount: 1,
                    errors: [
                        {
                            filePath: opts.canonicalPath,
                            line: 1,
                            column: 1,
                            severity: 'error',
                            source: 'tsc',
                            message: combined.split('\n')[0].slice(0, 400)
                        }
                    ],
                    durationMs,
                    command: commandText
                });
                return;
            }
            resolve({
                ran: true,
                ok: exitOk && parsed.totalCount === 0,
                tsconfigPath,
                errorCount: parsed.totalCount,
                errors: parsed.items,
                durationMs,
                command: commandText
            });
        });
    });
}
