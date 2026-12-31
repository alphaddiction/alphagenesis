'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const JITI_CLI = path.join(REPO_ROOT, 'node_modules', 'jiti', 'lib', 'jiti-cli.mjs');

const JITI_REDTEAM_SUITES = ['core/security-os/tests/red-team.test.ts'];

const JITI_SECURITY_SUITES = [
  'core/security-os/tests/red-team.test.ts',
  'core/security-os/tests/security-os.test.ts',
  'core/action-os/tests/approval-gate.test.ts',
  'core/identity-os/tests/pre-session-auth.test.ts',
  'core/ai-provider-os/providers/google/tests/cloud-gateway-routing.test.ts',
  'cloud/gateway/tests/gateway-admin.test.ts',
  'core/diagnostics/tests/diagnostics-telemetry.test.ts',
  'core/mcp/tests/vscode-mcp-bridge.test.ts',
  'core/action-os/tests/tanda-6.test.ts',
  'core/action-os/tests/tandas-1-2-3.test.ts'
];

const JS_SYNTAX_FILES = [
  'apps/desktop/main.js',
  'apps/desktop/main/app-auto-updater.js',
  'apps/desktop/main/config-manager.js',
  'apps/desktop/main/delta-updater.js',
  'apps/desktop/main/ipc-security.js',
  'apps/desktop/main/holo-update-hud.js',
  'apps/desktop/preload.js',
  'scripts/run-security-tests.js'
];

const NODE_TEST_SCRIPTS = ['scripts/tests/holo-installer-sfx.test.js'];

const PUBLIC_DOCS = [
  'README.md',
  'FEATURES.md',
  'SECURITY.md',
  'INTEGRATIONS.md',
  'ROADMAP.md',
  'CHANGELOG.md',
  'LICENSE'
];

const FORBIDDEN_DOC_PATTERNS = [
  /discord/i,
  /antigravity/i,
  /gsk_[A-Za-z0-9]/,
  /ALPHA-ADMIN/i,
  /botToken/i
];

function checkDocsPrivacyAndLinks() {
  const issues = [];
  for (const relDoc of PUBLIC_DOCS) {
    const absDoc = path.join(REPO_ROOT, relDoc);
    if (!fs.existsSync(absDoc)) {
      issues.push(`Documento faltante: ${relDoc}`);
      continue;
    }
    const content = fs.readFileSync(absDoc, 'utf8');
    for (const pattern of FORBIDDEN_DOC_PATTERNS) {
      if (pattern.test(content)) {
        issues.push(`Fuga/exclusión prohibida en ${relDoc}: ${pattern}`);
      }
    }
    const links = [...content.matchAll(/\]\((\.[^)#?\s]+)(?:#[^)\s]*)?\)/g)];
    for (const m of links) {
      const targetPath = path.resolve(path.dirname(absDoc), m[1]);
      if (!fs.existsSync(targetPath)) {
        issues.push(`Enlace roto en ${relDoc} -> ${m[1]}`);
      }
    }
  }

  const consentModalRel = 'src/components/alpha/HelpConsentsModal.tsx';
  const consentModalAbs = path.join(REPO_ROOT, consentModalRel);
  if (fs.existsSync(consentModalAbs)) {
    const modalText = fs.readFileSync(consentModalAbs, 'utf8');
    for (const pattern of FORBIDDEN_DOC_PATTERNS) {
      if (pattern.test(modalText)) {
        issues.push(`Fuga/exclusión prohibida en ${consentModalRel}: ${pattern}`);
      }
    }
  }

  if (issues.length > 0) {
    throw new Error(issues.join(' ; '));
  }
  return `Docs y enlaces verificados (${PUBLIC_DOCS.length} markdown + HelpConsentsModal)`;
}

function runNodeScript(args, quiet, timeoutMs = 120000) {
  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1'
  };
  return execFileSync(process.execPath, args, {
    cwd: REPO_ROOT,
    env: childEnv,
    encoding: 'utf8',
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024
  });
}

function main() {
  const argv = new Set(process.argv.slice(2));
  const mode = argv.has('--docs')
    ? 'docs'
    : argv.has('--redteam')
      ? 'redteam'
      : 'security';
  const jsonMode = argv.has('--json');
  const quiet = argv.has('--quiet') || jsonMode;

  const startedAt = Date.now();
  const checks = [];

  const recordStep = (name, kind, fn) => {
    const t0 = Date.now();
    if (!quiet) {
      console.log(`\n=== [${kind}] ${name} ===`);
    }
    try {
      const detail = fn();
      const durationMs = Date.now() - t0;
      const summaryLine =
        typeof detail === 'string' && detail.trim()
          ? detail
              .trim()
              .split(/\r?\n/)
              .slice(-2)
              .join(' | ')
              .slice(0, 220)
          : 'OK';
      checks.push({ name, kind, passed: true, durationMs, detail: summaryLine });
    } catch (err) {
      const durationMs = Date.now() - t0;
      const stderrText = String(err?.stderr || '').trim();
      const stdoutText = String(err?.stdout || '').trim();
      const rawMsg = stderrText || stdoutText || err?.message || String(err);
      const compactError = rawMsg.split(/\r?\n/).slice(-6).join(' | ').slice(0, 400);
      checks.push({ name, kind, passed: false, durationMs, error: compactError });
      if (!quiet) {
        console.error(`[FAIL] ${name}: ${compactError}`);
      }
    }
  };

  if (mode === 'redteam' || mode === 'security') {
    if (!fs.existsSync(JITI_CLI)) {
      throw new Error(`No se encontró ${JITI_CLI}. Ejecuta npm install primero.`);
    }
    const tsSuites = mode === 'redteam' ? JITI_REDTEAM_SUITES : JITI_SECURITY_SUITES;
    for (const rel of tsSuites) {
      recordStep(rel, 'jiti', () => runNodeScript([JITI_CLI, rel], quiet));
    }
  }

  if (mode === 'security') {
    for (const relJs of JS_SYNTAX_FILES) {
      recordStep(relJs, 'node-check', () => runNodeScript(['--check', relJs], quiet, 30000));
    }
    for (const relNodeTest of NODE_TEST_SCRIPTS) {
      recordStep(relNodeTest, 'node-test', () => runNodeScript([relNodeTest], quiet, 60000));
    }
  }

  if (mode === 'docs' || mode === 'security') {
    recordStep('public-docs-privacy-links', 'docs-audit', () => checkDocsPrivacyAndLinks());
  }

  const totalDurationMs = Date.now() - startedAt;
  const passedCount = checks.filter((c) => c.passed).length;
  const failedChecks = checks.filter((c) => !c.passed);
  const ok = failedChecks.length === 0;

  const summary = {
    ok,
    mode,
    durationMs: totalDurationMs,
    totalChecks: checks.length,
    passedChecks: passedCount,
    failedChecksCount: failedChecks.length,
    checks
  };

  if (jsonMode) {
    process.stdout.write(JSON.stringify(summary) + '\n');
  } else {
    console.log(
      `\n=== RESUMEN (${mode}): ${passedCount}/${checks.length} checks OK en ${totalDurationMs} ms ===`
    );
  }

  if (!ok) {
    process.exit(1);
  }
}

main();
