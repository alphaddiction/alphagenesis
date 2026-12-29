const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const SFX_MAGIC = Buffer.from('ALPHASFX', 'ascii');
const FOOTER_SIZE = 24;

function findCscPath() {
  const candidates = [
    'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
    'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function findWpfDir(cscPath) {
  const wpf = path.join(path.dirname(cscPath), 'WPF');
  return fs.existsSync(wpf) ? wpf : null;
}

/**
 * Envuelve un PNG de 256x256 en un contenedor .ico estándar de Windows cuando
 * no existe un archivo .ico precalculado en dist/.icon-ico.
 */
function createSinglePngIco(pngPath, icoOutPath) {
  const png = fs.readFileSync(pngPath);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Icon type
  header.writeUInt16LE(1, 4); // Image count
  header.writeUInt8(0, 6);    // 256px width -> 0 per ICO spec
  header.writeUInt8(0, 7);    // 256px height -> 0 per ICO spec
  header.writeUInt8(0, 8);    // Color palette count
  header.writeUInt8(0, 9);    // Reserved
  header.writeUInt16LE(1, 10); // Planes
  header.writeUInt16LE(32, 12); // Bit count
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18); // Data offset
  fs.writeFileSync(icoOutPath, Buffer.concat([header, png]));
  return icoOutPath;
}

function toNumericAssemblyVersion(semverStr) {
  const base = String(semverStr || '0.1.0').split('-')[0].trim();
  const parts = base.split('.').map((n) => {
    const parsed = parseInt(n, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  });
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4).join('.');
}

function buildHoloWrapperStub(options) {
  const rootDir = options.rootDir || path.resolve(__dirname, '..');
  const outExePath = options.outExePath;
  const appVersion = String(options.version || '0.1.2');
  const distIconPath = options.iconPath;

  const cscPath = findCscPath();
  if (!cscPath) {
    throw new Error('No se encontró csc.exe (.NET Framework 4.x) para compilar el instalador Holo-HUD.');
  }
  const wpfDir = findWpfDir(cscPath);
  if (!wpfDir) {
    throw new Error('No se encontró el directorio WPF junto a csc.exe.');
  }

  const csSourcePath = path.join(rootDir, 'build', 'installer', 'AlphaHoloInstaller.cs');
  const logoPngPath = path.join(rootDir, 'apps', 'desktop', 'alpha-logo.png');
  const fallbackPngIcon = path.join(rootDir, 'build', 'icon.png');

  if (!fs.existsSync(csSourcePath)) {
    throw new Error(`Falta el código fuente del instalador Holo-HUD: ${csSourcePath}`);
  }
  if (!fs.existsSync(logoPngPath)) {
    throw new Error(`Falta el emblema Alpha para el instalador: ${logoPngPath}`);
  }

  const tmpBuildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-holo-build-'));
  try {
    let iconPath = distIconPath && fs.existsSync(distIconPath) ? distIconPath : null;
    if (!iconPath && fs.existsSync(fallbackPngIcon)) {
      iconPath = createSinglePngIco(fallbackPngIcon, path.join(tmpBuildDir, 'alpha.ico'));
    }

    const numericVersion = toNumericAssemblyVersion(appVersion);
    const safeInfoVersion = appVersion.replace(/["\\]/g, '');
    const versionMetaPath = path.join(tmpBuildDir, 'VersionMeta.cs');
    fs.writeFileSync(
      versionMetaPath,
      [
        'using System.Reflection;',
        '[assembly: AssemblyTitle("Alpha Genesis Setup")]',
        '[assembly: AssemblyProduct("Alpha Genesis")]',
        '[assembly: AssemblyCompany("Alpha Genesis Lab")]',
        `[assembly: AssemblyVersion("${numericVersion}")]`,
        `[assembly: AssemblyFileVersion("${numericVersion}")]`,
        `[assembly: AssemblyInformationalVersion("${safeInfoVersion}")]`
      ].join('\n'),
      'utf8'
    );

    const args = [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      '/codepage:65001',
      `/out:${outExePath}`,
      `/r:${path.join(wpfDir, 'PresentationFramework.dll')}`,
      `/r:${path.join(wpfDir, 'PresentationCore.dll')}`,
      `/r:${path.join(wpfDir, 'WindowsBase.dll')}`,
      '/r:System.Xaml.dll',
      '/r:System.Windows.Forms.dll',
      '/r:System.Drawing.dll',
      `/resource:${logoPngPath},alpha-logo.png`
    ];
    if (iconPath) {
      args.push(`/win32icon:${iconPath}`);
    }
    args.push(csSourcePath, versionMetaPath);

    try {
      execFileSync(cscPath, args, { stdio: 'pipe' });
    } catch (err) {
      const stdout = err && err.stdout ? String(err.stdout) : '';
      const stderr = err && err.stderr ? String(err.stderr) : '';
      throw new Error(`Error compilando AlphaHoloInstaller.cs con csc.exe: ${err.message}\n${stdout}\n${stderr}`.trim());
    }
    return outExePath;
  } finally {
    fs.rmSync(tmpBuildDir, { recursive: true, force: true });
  }
}

function appendFileChunked(sourcePath, destFd) {
  const buf = Buffer.allocUnsafe(1024 * 1024);
  const srcFd = fs.openSync(sourcePath, 'r');
  let bytesReadTotal = 0;
  try {
    while (true) {
      const n = fs.readSync(srcFd, buf, 0, buf.length, null);
      if (n <= 0) break;
      let offset = 0;
      while (offset < n) {
        offset += fs.writeSync(destFd, buf, offset, n - offset);
      }
      bytesReadTotal += n;
    }
  } finally {
    fs.closeSync(srcFd);
  }
  return bytesReadTotal;
}

function moveFileSyncSafe(srcPath, destPath) {
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      fs.copyFileSync(srcPath, destPath);
      fs.unlinkSync(srcPath);
      return;
    }
    throw err;
  }
}

function assembleSfxExecutable(stubExePath, payloadExePath, outputExePath) {
  const tmpOut = `${outputExePath}.sfx-tmp`;
  const dstFd = fs.openSync(tmpOut, 'w');
  try {
    const stubSize = appendFileChunked(stubExePath, dstFd);
    const payloadSize = appendFileChunked(payloadExePath, dstFd);

    const footer = Buffer.alloc(FOOTER_SIZE);
    SFX_MAGIC.copy(footer, 0);
    footer.writeBigInt64LE(BigInt(stubSize), 8);
    footer.writeBigInt64LE(BigInt(payloadSize), 16);
    fs.writeSync(dstFd, footer, 0, FOOTER_SIZE);
  } catch (err) {
    fs.closeSync(dstFd);
    if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    throw err;
  }
  fs.closeSync(dstFd);
  moveFileSyncSafe(tmpOut, outputExePath);
}

function readSfxFooter(exePath) {
  const stat = fs.statSync(exePath);
  if (stat.size < FOOTER_SIZE) return null;
  const fd = fs.openSync(exePath, 'r');
  try {
    const footer = Buffer.alloc(FOOTER_SIZE);
    fs.readSync(fd, footer, 0, FOOTER_SIZE, stat.size - FOOTER_SIZE);
    if (!footer.subarray(0, 8).equals(SFX_MAGIC)) return null;
    const payloadOffset = Number(footer.readBigInt64LE(8));
    const payloadLength = Number(footer.readBigInt64LE(16));
    if (
      payloadOffset <= 0 ||
      payloadLength <= 0 ||
      payloadOffset + payloadLength + FOOTER_SIZE !== stat.size
    ) {
      return null;
    }
    return { payloadOffset, payloadLength, totalSize: stat.size };
  } finally {
    fs.closeSync(fd);
  }
}

function hashFileSha512Base64(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('base64')));
    stream.on('error', reject);
  });
}

async function rebuildBlockMapAndUpdateInfo(exePath, existingUpdateInfo) {
  const blockMapPath = `${exePath}.blockmap`;
  const stat = fs.statSync(exePath);
  const sha512 = await hashFileSha512Base64(exePath);

  let blockMapInfo = null;
  try {
    const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap');
    blockMapInfo = await buildBlockMap(exePath, 'gzip', blockMapPath);
  } catch (err) {
    console.warn(`[HoloInstaller] Aviso regenerando blockmap (${err.message})`);
  }

  const resolvedInfo = {
    ...(existingUpdateInfo || {}),
    ...(blockMapInfo || {}),
    sha512,
    size: stat.size
  };
  if (existingUpdateInfo && typeof existingUpdateInfo === 'object') {
    Object.assign(existingUpdateInfo, resolvedInfo);
  }
  return resolvedInfo;
}

async function trySignAuthenticodeIfConfigured(exePath) {
  const cscLink = String(process.env.CSC_LINK || process.env.WIN_CSC_LINK || '').trim();
  const cscPass = String(process.env.CSC_KEY_PASSWORD || process.env.WIN_CSC_KEY_PASSWORD || '').trim();
  if (!cscLink || !fs.existsSync(cscLink)) {
    return { signed: false, reason: 'no_cert' };
  }

  const sdkRoots = [
    'C:\\Program Files (x86)\\Windows Kits\\10\\bin',
    'C:\\Program Files\\Windows Kits\\10\\bin'
  ];
  let signtoolPath = null;
  for (const base of sdkRoots) {
    if (!fs.existsSync(base)) continue;
    const versions = fs.readdirSync(base).filter((d) => /^\d+\./.test(d)).sort().reverse();
    for (const v of versions) {
      const candidate = path.join(base, v, 'x64', 'signtool.exe');
      if (fs.existsSync(candidate)) {
        signtoolPath = candidate;
        break;
      }
    }
    if (signtoolPath) break;
  }
  if (!signtoolPath) {
    console.warn('[HoloInstaller] CSC_LINK presente pero no se encontró signtool.exe en el SDK.');
    return { signed: false, reason: 'no_signtool' };
  }

  const args = [
    'sign',
    '/f',
    cscLink,
    ...(cscPass ? ['/p', cscPass] : []),
    '/fd',
    'SHA256',
    '/tr',
    'http://timestamp.digicert.com',
    '/td',
    'SHA256',
    exePath
  ];
  execFileSync(signtoolPath, args, { stdio: 'inherit' });
  return { signed: true, signtoolPath };
}

async function artifactBuildCompleted(event) {
  if (!event || !event.file) return;
  const filePath = String(event.file);
  const targetName = event.target && event.target.name;

  // Ignorar archivos auxiliares (.blockmap, etc.) o plataformas distintas de Windows NSIS
  if (process.platform !== 'win32') return;
  if (targetName !== 'nsis') return;
  if (!filePath.toLowerCase().endsWith('.exe')) return;
  if (!fs.existsSync(filePath)) return;

  // Evitar doble envoltura si ya contiene pie ALPHASFX
  if (readSfxFooter(filePath)) {
    return;
  }

  const distDir = path.dirname(filePath);
  const rootDir = path.resolve(__dirname, '..');
  const pkgPath = path.join(rootDir, 'package.json');
  const pkgVersion =
    (event.packager && event.packager.appInfo && event.packager.appInfo.version) ||
    (fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version : '0.1.2');

  // Mantener workTmp en el mismo volumen que distDir evita errores EXDEV cuando
  // os.tmpdir() está en C:\ y el workspace de CI en otro disco (ej. D:\ en GitHub Actions).
  const workTmp = fs.mkdtempSync(path.join(distDir, '.alpha-holo-sfx-'));
  const payloadBackupPath = path.join(workTmp, 'nsis-payload.exe');
  const stubExePath = path.join(workTmp, 'AlphaHoloStub.exe');

  try {
    console.log(`[HoloInstaller] Compilando interfaz Holo-HUD v${pkgVersion} para ${path.basename(filePath)}...`);
    buildHoloWrapperStub({
      rootDir,
      version: pkgVersion,
      outExePath: stubExePath,
      iconPath: path.join(distDir, '.icon-ico', 'icon.ico')
    });

    moveFileSyncSafe(filePath, payloadBackupPath);
    assembleSfxExecutable(stubExePath, payloadBackupPath, filePath);

    const signOutcome = await trySignAuthenticodeIfConfigured(filePath);
    if (signOutcome.signed) {
      console.log('[HoloInstaller] Firma Authenticode SHA-256 aplicada al instalador Holo-HUD.');
    }

    const updated = await rebuildBlockMapAndUpdateInfo(filePath, event.updateInfo);
    const sizeMb = (updated.size / (1024 * 1024)).toFixed(1);
    console.log(
      `[HoloInstaller] Instalador Holo-HUD ensamblado (${sizeMb} MB). Blockmap y SHA-512 actualizados para autoUpdater.`
    );
  } finally {
    fs.rmSync(workTmp, { recursive: true, force: true });
  }
}

module.exports = artifactBuildCompleted;
module.exports.artifactBuildCompleted = artifactBuildCompleted;
module.exports.buildHoloWrapperStub = buildHoloWrapperStub;
module.exports.assembleSfxExecutable = assembleSfxExecutable;
module.exports.readSfxFooter = readSfxFooter;
module.exports.rebuildBlockMapAndUpdateInfo = rebuildBlockMapAndUpdateInfo;
