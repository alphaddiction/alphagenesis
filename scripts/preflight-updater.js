#!/usr/bin/env node
/**
 * Alpha Preflight & Auto-Updater
 * Comprueba dependencias críticas, cliente Prisma y actualizaciones de Electron antes del arranque.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const { execSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const appDataDir = process.env.APPDATA || process.env.HOME || rootDir;
const stateDir = path.join(appDataDir, 'alpha-addiction');
const reportPath = path.join(stateDir, 'preflight-status.json');

const REQUIRED_PACKAGES = [
  'electron',
  'next',
  'react',
  'react-dom',
  'ts-node',
  'typescript',
  'lucide-react',
  '@prisma/client',
  'zod'
];

function parseSemver(ver) {
  if (!ver) return [0, 0, 0];
  const clean = String(ver).replace(/^[^0-9]*/, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function isNewerVersion(latest, current) {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function fetchLatestPackageMeta(pkgName, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const req = https.get(
      `https://registry.npmjs.org/${encodeURIComponent(pkgName)}/latest`,
      { timeout: timeoutMs, headers: { Accept: 'application/json' } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve({
              version: parsed.version || null,
              enginesNode: parsed.engines?.node || null
            });
          } catch {
            resolve(null);
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

async function fetchLatestPackageVersion(pkgName, timeoutMs = 4500) {
  const meta = await fetchLatestPackageMeta(pkgName, timeoutMs);
  return meta ? meta.version : null;
}

function satisfiesMinNode(requiredRange, currentNodeVersion) {
  if (!requiredRange) return true;
  const match = String(requiredRange).match(/>=?\s*(\d+\.\d+\.\d+)/);
  if (!match) return true;
  return !isNewerVersion(match[1], currentNodeVersion);
}

function getInstalledPackageVersion(pkgName) {
  try {
    const pkgJsonPath = path.join(rootDir, 'node_modules', pkgName, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) return null;
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    return pkg.version || null;
  } catch {
    return null;
  }
}

function saveReport(report) {
  try {
    if (!fs.existsSync(stateDir)) {
      fs.mkdirSync(stateDir, { recursive: true });
    }
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  } catch {
    // Ignorar fallo de escritura fuera del workspace en sandboxes restringidos
  }
}

async function runPreflight() {
  const autoUpdateElectron = !process.argv.includes('--check-only');
  const report = {
    checkedAt: new Date().toISOString(),
    dependenciesOk: true,
    missingPackages: [],
    repairedDependencies: false,
    prismaClientReady: false,
    electronInstalled: null,
    electronLatest: null,
    electronUpdated: false,
    notes: []
  };

  console.log('[Alpha Preflight] Verificando componentes necesarios para el arranque...');

  // 1. Verificar node_modules y dependencias esenciales
  const missing = REQUIRED_PACKAGES.filter((pkg) => !getInstalledPackageVersion(pkg));
  report.missingPackages = missing;

  if (missing.length > 0) {
    console.log(`[Alpha Preflight] Faltan componentes requeridos (${missing.join(', ')}). Instalando dependencias...`);
    try {
      execSync('npm install --no-audit --no-fund', { cwd: rootDir, stdio: 'inherit' });
      report.repairedDependencies = true;
      report.missingPackages = REQUIRED_PACKAGES.filter((pkg) => !getInstalledPackageVersion(pkg));
      report.dependenciesOk = report.missingPackages.length === 0;
    } catch (err) {
      report.dependenciesOk = false;
      report.notes.push(`Error instalando dependencias: ${err.message}`);
      console.warn('[Alpha Preflight] No se pudieron instalar todas las dependencias:', err.message);
    }
  } else {
    console.log('[Alpha Preflight] Dependencias base verificadas correctamente.');
  }

  // 2. Verificar cliente Prisma generado
  const prismaClientPath = path.join(rootDir, 'node_modules', '.prisma', 'client');
  if (fs.existsSync(prismaClientPath)) {
    report.prismaClientReady = true;
  } else {
    console.log('[Alpha Preflight] Cliente Prisma no encontrado. Generando @prisma/client...');
    try {
      execSync('npx prisma generate', { cwd: rootDir, stdio: 'inherit' });
      report.prismaClientReady = fs.existsSync(prismaClientPath);
    } catch (err) {
      report.notes.push(`Aviso generando Prisma Client: ${err.message}`);
      console.warn('[Alpha Preflight] No se pudo generar Prisma Client:', err.message);
    }
  }

  // 3. Comprobar binario de Electron y actualización compatible con Node.js actual
  const electronBinaryPath = path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe');
  const currentElectron = getInstalledPackageVersion('electron');
  report.electronInstalled = currentElectron;
  console.log(`[Alpha Preflight] Electron instalado: ${currentElectron || 'no instalado'}. Buscando actualizaciones...`);

  const latestMeta = await fetchLatestPackageMeta('electron');
  const latestElectron = latestMeta?.version || null;
  report.electronLatest = latestElectron;

  const isElectronBinaryPresent = fs.existsSync(electronBinaryPath);
  const nodeCompatible = satisfiesMinNode(latestMeta?.enginesNode, process.versions.node);

  if (!isElectronBinaryPresent) {
    console.log('[Alpha Preflight] Binario electron.exe ausente. Reparando Electron v41.7.1 compatible...');
    try {
      execSync('npm install --save-dev electron@41.7.1 --no-audit --no-fund', { cwd: rootDir, stdio: 'inherit' });
      report.electronInstalled = getInstalledPackageVersion('electron');
      report.electronUpdated = true;
    } catch (err) {
      report.notes.push(`Fallo reparando Electron: ${err.message}`);
    }
  } else if (!latestElectron) {
    report.notes.push('Sin conexión al registro npm; omitiendo comprobación remota de Electron.');
    console.log('[Alpha Preflight] Sin acceso al registro npm (modo offline). Continuando con versión actual.');
  } else if (!nodeCompatible) {
    report.notes.push(`Electron ${latestElectron} requiere Node ${latestMeta.enginesNode} (actual: v${process.versions.node}). Se mantiene v${currentElectron}.`);
    console.log(`[Alpha Preflight] Electron v${latestElectron} requiere Node ${latestMeta.enginesNode} (actual v${process.versions.node}). Manteniendo v${currentElectron} estable.`);
  } else if (!currentElectron || isNewerVersion(latestElectron, currentElectron)) {
    console.log(`[Alpha Preflight] Nueva versión compatible de Electron detectada: ${currentElectron || 'ninguna'} -> ${latestElectron}`);
    if (autoUpdateElectron) {
      try {
        console.log(`[Alpha Preflight] Descargando e instalando electron@${latestElectron}...`);
        execSync(`npm install --save-dev electron@${latestElectron} --no-audit --no-fund`, {
          cwd: rootDir,
          stdio: 'inherit'
        });
        report.electronInstalled = getInstalledPackageVersion('electron');
        report.electronUpdated = true;
        console.log(`[Alpha Preflight] Electron actualizado con éxito a v${report.electronInstalled}.`);
      } catch (err) {
        report.notes.push(`Fallo actualizando Electron a ${latestElectron}: ${err.message}`);
        console.warn('[Alpha Preflight] No se pudo actualizar Electron automáticamente:', err.message);
      }
    }
  } else {
    console.log(`[Alpha Preflight] Electron está al día (v${currentElectron}).`);
  }

  saveReport(report);
  return report;
}

if (require.main === module) {
  runPreflight()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Alpha Preflight] Error inesperado:', err);
      process.exit(0); // Fail-open para no impedir el arranque si hay un error transitorio
    });
}

module.exports = { runPreflight, fetchLatestPackageVersion, getInstalledPackageVersion, isNewerVersion };
