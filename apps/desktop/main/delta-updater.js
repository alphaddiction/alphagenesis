const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const MANIFEST_FILENAME = 'alpha-delta-manifest.json';
const PAYLOAD_FILENAME = 'alpha-delta-payload.zip';

const TRACKED_ROOT_DIRS = Object.freeze([
  'apps/desktop',
  'core',
  'shared',
  'backend',
  'public',
  '.next'
]);

const TRACKED_ROOT_FILES = Object.freeze([
  'package.json',
  'next.config.ts',
  'tsconfig.json'
]);

function normalizeRelPath(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function assertSafeRelativeAssetPath(relPath) {
  const clean = normalizeRelPath(relPath);
  if (
    !clean ||
    clean.includes('\0') ||
    clean.includes('..') ||
    /^[a-zA-Z]:/.test(clean) ||
    clean.startsWith('/')
  ) {
    throw new Error(`Ruta de actualización insegura detectada: "${relPath}"`);
  }
  const allowed =
    TRACKED_ROOT_FILES.includes(clean) ||
    TRACKED_ROOT_DIRS.some((dir) => clean === dir || clean.startsWith(`${dir}/`));
  if (!allowed) {
    throw new Error(`Ruta fuera de las carpetas permitidas para parche incremental: "${clean}"`);
  }
  return clean;
}

function shouldSkipTrackedFile(relPath) {
  const clean = normalizeRelPath(relPath);
  if (clean.startsWith('.next/cache/') || clean === '.next/cache') return true;
  if (clean.startsWith('.next/dev/') || clean === '.next/dev') return true;
  if (clean.startsWith('.next/types/') || clean === '.next/types') return true;
  if (/\.test\.(ts|tsx|js|jsx)$/i.test(clean)) return true;
  if (/\.spec\.(ts|tsx|js|jsx)$/i.test(clean)) return true;
  if (/\.map$/i.test(clean)) return true;
  if (clean.includes('/node_modules/') || clean.startsWith('node_modules/')) return true;
  return false;
}

function compareSemver(a, b) {
  const parse = (v) =>
    String(v || '0.0.0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => {
        const parsed = parseInt(n, 10);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    sha256: sha256Buffer(buf),
    size: buf.length
  };
}

function resolveElectronRuntimeVersion(rootDir, pkg, overrideElectronVersion) {
  if (overrideElectronVersion) {
    return String(overrideElectronVersion).trim();
  }
  if (typeof process !== 'undefined' && process.versions && process.versions.electron) {
    return String(process.versions.electron).trim();
  }
  try {
    const elPkgPath = path.join(rootDir, 'node_modules', 'electron', 'package.json');
    if (fs.existsSync(elPkgPath)) {
      const elPkg = JSON.parse(fs.readFileSync(elPkgPath, 'utf8'));
      if (elPkg && elPkg.version) {
        return String(elPkg.version).trim();
      }
    }
  } catch {}
  return String(pkg?.devDependencies?.electron || '')
    .trim()
    .replace(/^[\^~>=<\s]+/, '');
}

function computeEngineHash(rootDir, options = {}) {
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : {};
  const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
  const sortedDeps = {};
  for (const key of Object.keys(deps).sort()) {
    sortedDeps[key] = deps[key];
  }

  const schemaPath = path.join(rootDir, 'prisma', 'schema.prisma');
  const schemaHash = fs.existsSync(schemaPath)
    ? sha256Buffer(
        Buffer.from(fs.readFileSync(schemaPath, 'utf8').replace(/\r\n/g, '\n'), 'utf8')
      )
    : '';

  const payload = JSON.stringify({
    dependencies: sortedDeps,
    electron: resolveElectronRuntimeVersion(rootDir, pkg, options.electronVersion),
    overrides: pkg.overrides || {},
    prismaSchemaSha256: schemaHash
  });
  return sha256Buffer(Buffer.from(payload, 'utf8')).slice(0, 24);
}

function collectTrackedAppFiles(rootDir) {
  const result = {};

  const walkDir = (absDir, relPrefix) => {
    if (!fs.existsSync(absDir)) return;
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = normalizeRelPath(relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
      if (shouldSkipTrackedFile(rel)) continue;
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        walkDir(abs, rel);
      } else if (entry.isFile()) {
        result[rel] = sha256File(abs);
      }
    }
  };

  for (const relDir of TRACKED_ROOT_DIRS) {
    walkDir(path.join(rootDir, relDir), relDir);
  }
  for (const relFile of TRACKED_ROOT_FILES) {
    const abs = path.join(rootDir, relFile);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      result[relFile] = sha256File(abs);
    }
  }

  return result;
}

function readLocalManifest(rootDir) {
  const candidate = path.join(rootDir, MANIFEST_FILENAME);
  if (!fs.existsSync(candidate)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.files) return null;
    return parsed;
  } catch {
    return null;
  }
}

function planDeltaDiff(rootDir, remoteManifest) {
  if (!remoteManifest || typeof remoteManifest !== 'object' || !remoteManifest.files) {
    throw new Error('Manifiesto delta remoto inválido.');
  }

  const changedPaths = [];
  let unchangedCount = 0;

  for (const rawRel of Object.keys(remoteManifest.files).sort()) {
    const rel = assertSafeRelativeAssetPath(rawRel);
    const remoteMeta = remoteManifest.files[rawRel];
    const expectedSha = String(remoteMeta?.sha256 || '').trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expectedSha)) {
      throw new Error(`Hash SHA-256 inválido en manifiesto para "${rel}".`);
    }

    const diskPath = path.join(rootDir, rel);
    if (fs.existsSync(diskPath) && fs.statSync(diskPath).isFile()) {
      try {
        const localSha = sha256File(diskPath).sha256;
        if (localSha === expectedSha) {
          unchangedCount += 1;
          continue;
        }
      } catch {}
    }
    changedPaths.push(rel);
  }

  const deletedPaths = [];
  const localManifest = readLocalManifest(rootDir);
  if (localManifest && localManifest.files && typeof localManifest.files === 'object') {
    for (const oldRawRel of Object.keys(localManifest.files).sort()) {
      try {
        const oldRel = assertSafeRelativeAssetPath(oldRawRel);
        if (!(oldRel in remoteManifest.files)) {
          deletedPaths.push(oldRel);
        }
      } catch {}
    }
  }

  return {
    changedPaths,
    unchangedCount,
    deletedPaths
  };
}

function isInstallDirWritable(rootDir) {
  const probePath = path.join(rootDir, `.alpha-write-probe-${Date.now()}.tmp`);
  try {
    fs.writeFileSync(probePath, 'ok', 'utf8');
    fs.unlinkSync(probePath);
    return true;
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url, fetchOverride, timeoutMs = 15000) {
  const fn = fetchOverride || globalThis.fetch;
  if (typeof fn !== 'function') {
    throw new Error('fetch no disponible en este runtime.');
  }
  return fn(url, {
    method: 'GET',
    headers: { 'User-Agent': 'Alpha-Updater/1.0' },
    signal: AbortSignal.timeout(timeoutMs)
  });
}

async function readResponseBuffer(res, onProgress) {
  if (typeof res.arrayBuffer === 'function' && !res.body) {
    const ab = await res.arrayBuffer();
    if (onProgress) onProgress(100);
    return Buffer.from(ab);
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const total = Number(res.headers?.get?.('content-length') || 0);
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const buf = Buffer.from(value);
        chunks.push(buf);
        received += buf.length;
        if (onProgress && total > 0) {
          onProgress(Math.min(99, Math.round((received / total) * 100)));
        }
      }
    }
    if (onProgress) onProgress(100);
    return Buffer.concat(chunks);
  }

  const ab = await res.arrayBuffer();
  if (onProgress) onProgress(100);
  return Buffer.from(ab);
}

async function checkDeltaEligibility({ feedUrl, currentVersion, rootDir, fetchOverride, electronVersion }) {
  const cleanFeed = String(feedUrl || '').trim().replace(/\/+$/, '');
  if (!cleanFeed) {
    return { eligible: false, reason: 'no_feed_url' };
  }
  if (!isInstallDirWritable(rootDir)) {
    return { eligible: false, reason: 'install_dir_not_writable' };
  }

  try {
    const manifestUrl = `${cleanFeed}/${MANIFEST_FILENAME}`;
    const res = await fetchWithTimeout(manifestUrl, fetchOverride, 12000);
    if (!res || !res.ok) {
      return { eligible: false, reason: `manifest_http_${res?.status || 'err'}` };
    }
    const manifest = JSON.parse(await res.text());
    if (
      !manifest ||
      manifest.schemaVersion !== 1 ||
      !manifest.version ||
      !manifest.engineHash ||
      !manifest.files
    ) {
      return { eligible: false, reason: 'invalid_manifest' };
    }

    if (compareSemver(manifest.version, currentVersion) <= 0) {
      return {
        eligible: false,
        upToDate: true,
        reason: 'up_to_date',
        remoteVersion: manifest.version
      };
    }

    const localEngineHash = computeEngineHash(rootDir, { electronVersion });
    if (String(manifest.engineHash) !== String(localEngineHash)) {
      return {
        eligible: false,
        reason: 'engine_hash_changed',
        remoteVersion: manifest.version
      };
    }

    const diff = planDeltaDiff(rootDir, manifest);
    return {
      eligible: true,
      remoteManifest: manifest,
      changedCount: diff.changedPaths.length,
      unchangedCount: diff.unchangedCount,
      deletedCount: diff.deletedPaths.length
    };
  } catch (err) {
    return {
      eligible: false,
      reason: err?.message || 'manifest_fetch_failed'
    };
  }
}

async function downloadAndStageDelta({
  feedUrl,
  remoteManifest,
  rootDir,
  stagingRootDir,
  onProgress,
  fetchOverride
}) {
  const cleanFeed = String(feedUrl || '').trim().replace(/\/+$/, '');
  const payloadFile = String(remoteManifest.payloadFile || PAYLOAD_FILENAME).trim();
  const payloadUrl = `${cleanFeed}/${payloadFile}`;

  const diff = planDeltaDiff(rootDir, remoteManifest);
  const res = await fetchWithTimeout(payloadUrl, fetchOverride, 120000);
  if (!res || !res.ok) {
    throw new Error(`Error descargando paquete incremental (${res?.status || 'network'})`);
  }

  const payloadBuf = await readResponseBuffer(res, onProgress);
  if (remoteManifest.payloadSha256) {
    const actualZipSha = sha256Buffer(payloadBuf);
    if (actualZipSha !== String(remoteManifest.payloadSha256).toLowerCase()) {
      throw new Error('Verificación SHA-256 del paquete incremental fallida.');
    }
  }

  const PizZip = require('pizzip');
  const zip = new PizZip(payloadBuf);

  const versionDir = path.join(stagingRootDir, `v${remoteManifest.version}`);
  const filesStageDir = path.join(versionDir, 'files');
  const backupDir = path.join(versionDir, 'backup');
  fs.rmSync(versionDir, { recursive: true, force: true });
  fs.mkdirSync(filesStageDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  for (const rel of diff.changedPaths) {
    const entry = zip.file(rel);
    if (!entry) {
      throw new Error(`El paquete delta no contiene el archivo esperado "${rel}".`);
    }
    const contentBuf = entry.asNodeBuffer();
    const expectedSha = String(remoteManifest.files[rel]?.sha256 || '').toLowerCase();
    if (sha256Buffer(contentBuf) !== expectedSha) {
      throw new Error(`El archivo "${rel}" no supera la comprobación SHA-256.`);
    }
    const destStageFile = path.join(filesStageDir, rel);
    fs.mkdirSync(path.dirname(destStageFile), { recursive: true });
    fs.writeFileSync(destStageFile, contentBuf);
  }

  const manifestStagingPath = path.join(versionDir, MANIFEST_FILENAME);
  fs.writeFileSync(manifestStagingPath, JSON.stringify(remoteManifest, null, 2), 'utf8');

  const planPath = path.join(versionDir, 'delta-plan.json');
  const plan = {
    version: remoteManifest.version,
    rootDir,
    filesStageDir,
    backupDir,
    manifestStagingPath,
    manifestDestPath: path.join(rootDir, MANIFEST_FILENAME),
    changedPaths: diff.changedPaths,
    deletedPaths: diff.deletedPaths,
    unchangedCount: diff.unchangedCount,
    downloadBytes: payloadBuf.length
  };
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');

  const psScriptPath = path.join(versionDir, 'apply-delta.ps1');
  fs.writeFileSync(psScriptPath, generatePowerShellApplierScript(), 'utf8');

  return {
    ready: true,
    planPath,
    psScriptPath,
    version: remoteManifest.version,
    changedCount: diff.changedPaths.length,
    unchangedCount: diff.unchangedCount,
    deletedCount: diff.deletedPaths.length,
    downloadBytes: payloadBuf.length
  };
}

function generatePowerShellApplierScript() {
  return [
    'param(',
    '  [Parameter(Mandatory=$true)][string]$PlanPath,',
    '  [int]$WaitPid = 0,',
    '  [string]$RelaunchExe = "",',
    '  [switch]$ShowHud,',
    '  [string]$TargetVersion = ""',
    ')',
    '$ErrorActionPreference = "Stop"',
    '$hudSync = $null',
    '$hudRunspace = $null',
    '$hudPs = $null',
    '$hudHandle = $null',
    'if ($ShowHud) {',
    '  try {',
    '    $hudSync = [hashtable]::Synchronized(@{ Pct = 8; Status = "Preparando archivos del parche..."; Done = $false; Version = $TargetVersion })',
    '    $hudRunspace = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace()',
    '    $hudRunspace.ApartmentState = [System.Threading.ApartmentState]::STA',
    '    $hudRunspace.ThreadOptions = [System.Management.Automation.Runspaces.PSThreadOptions]::ReuseThread',
    '    $hudRunspace.Open()',
    '    $hudRunspace.SessionStateProxy.SetVariable("HudSync", $hudSync)',
    '    $hudPs = [System.Management.Automation.PowerShell]::Create()',
    '    $hudPs.Runspace = $hudRunspace',
    '    $null = $hudPs.AddScript({',
    '      try {',
    '        Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase',
    '        $win = New-Object System.Windows.Window',
    '        $win.Title = "Actualizando Alpha Genesis"',
    '        $win.Width = 440; $win.Height = 200',
    '        $win.WindowStartupLocation = [System.Windows.WindowStartupLocation]::CenterScreen',
    '        $win.WindowStyle = [System.Windows.WindowStyle]::None',
    '        $win.AllowsTransparency = $true; $win.Background = [System.Windows.Media.Brushes]::Transparent',
    '        $win.ResizeMode = [System.Windows.ResizeMode]::NoResize; $win.Topmost = $true',
    '        $card = New-Object System.Windows.Controls.Border',
    '        $card.CornerRadius = New-Object System.Windows.CornerRadius(20)',
    '        $card.BorderThickness = New-Object System.Windows.Thickness(1.2)',
    '        $card.Padding = New-Object System.Windows.Thickness(26,22,26,22)',
    '        $card.BorderBrush = [System.Windows.Media.Brushes]::DeepSkyBlue',
    '        $card.Background = (New-Object System.Windows.Media.BrushConverter).ConvertFromString("#F20A0E22")',
    '        $stack = New-Object System.Windows.Controls.StackPanel',
    '        $stack.VerticalAlignment = [System.Windows.VerticalAlignment]::Center',
    '        $title = New-Object System.Windows.Controls.TextBlock',
    '        $title.Text = "A L P H A   G E N E S I S"',
    '        $title.FontSize = 16; $title.FontWeight = [System.Windows.FontWeights]::Bold',
    '        $title.Foreground = [System.Windows.Media.Brushes]::White',
    '        $title.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center',
    '        $badge = New-Object System.Windows.Controls.TextBlock',
    '        $verTxt = if ($HudSync.Version) { "Actualización Delta v$($HudSync.Version) · SHA-256" } else { "Actualización Delta Rápida · SHA-256" }',
    '        $badge.Text = $verTxt; $badge.FontSize = 11',
    '        $badge.Foreground = [System.Windows.Media.Brushes]::Cyan',
    '        $badge.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center',
    '        $badge.Margin = New-Object System.Windows.Thickness(0,4,0,16)',
    '        $track = New-Object System.Windows.Controls.Border',
    '        $track.Width = 372; $track.Height = 8; $track.CornerRadius = New-Object System.Windows.CornerRadius(4)',
    '        $track.Background = (New-Object System.Windows.Media.BrushConverter).ConvertFromString("#151C3A")',
    '        $track.ClipToBounds = $true',
    '        $fill = New-Object System.Windows.Controls.Border',
    '        $fill.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Left',
    '        $fill.CornerRadius = New-Object System.Windows.CornerRadius(4); $fill.Width = 24',
    '        $fill.Background = New-Object System.Windows.Media.LinearGradientBrush([System.Windows.Media.Colors]::DeepSkyBlue, [System.Windows.Media.Colors]::MediumPurple, 0)',
    '        $track.Child = $fill',
    '        $status = New-Object System.Windows.Controls.TextBlock',
    '        $status.Text = $HudSync.Status; $status.FontSize = 11.5',
    '        $status.Foreground = [System.Windows.Media.Brushes]::LightSlateGray',
    '        $status.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center',
    '        $status.Margin = New-Object System.Windows.Thickness(0,10,0,0)',
    '        $null = $stack.Children.Add($title); $null = $stack.Children.Add($badge)',
    '        $null = $stack.Children.Add($track); $null = $stack.Children.Add($status)',
    '        $card.Child = $stack; $win.Content = $card',
    '        $timer = New-Object System.Windows.Threading.DispatcherTimer',
    '        $timer.Interval = [TimeSpan]::FromMilliseconds(90)',
    '        $timer.Add_Tick({',
    '          $pct = [Math]::Max(4, [Math]::Min(100, [double]$HudSync.Pct))',
    '          $fill.Width = [Math]::Round(372.0 * ($pct / 100.0))',
    '          $status.Text = [string]$HudSync.Status',
    '          if ($HudSync.Done) { $timer.Stop(); $win.Close() }',
    '        })',
    '        $timer.Start()',
    '        $null = $win.ShowDialog()',
    '      } catch {}',
    '    })',
    '    $hudHandle = $hudPs.BeginInvoke()',
    '  } catch { $hudSync = $null }',
    '}',
    'if ($WaitPid -gt 0) {',
    '  for ($i = 0; $i -lt 60; $i++) {',
    '    $p = Get-Process -Id $WaitPid -ErrorAction SilentlyContinue',
    '    if (-not $p) { break }',
    '    Start-Sleep -Milliseconds 250',
    '  }',
    '}',
    '$plan = Get-Content -LiteralPath $PlanPath -Raw -Encoding UTF8 | ConvertFrom-Json',
    '$copied = @()',
    '$backedUp = @()',
    '$totalOps = [Math]::Max(1, (@($plan.changedPaths).Count + @($plan.deletedPaths).Count))',
    '$opIndex = 0',
    'function Copy-WithRetry([string]$src, [string]$dst) {',
    '  $dir = [System.IO.Path]::GetDirectoryName($dst)',
    '  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }',
    '  for ($a = 1; $a -le 15; $a++) {',
    '    try { [System.IO.File]::Copy($src, $dst, $true); return } catch {',
    '      if ($a -eq 15) { throw }',
    '      Start-Sleep -Milliseconds 250',
    '    }',
    '  }',
    '}',
    'try {',
    '  foreach ($rel in $plan.changedPaths) {',
    '    $opIndex++',
    '    if ($hudSync) {',
    '      $hudSync.Pct = [Math]::Min(88, [int](15 + (73.0 * $opIndex / $totalOps)))',
    '      $hudSync.Status = "Actualizando archivo $opIndex de $totalOps..."',
    '    }',
    '    $normRel = ($rel -replace "/", "\\\\")',
    '    $src = [System.IO.Path]::Combine($plan.filesStageDir, $normRel)',
    '    $dst = [System.IO.Path]::Combine($plan.rootDir, $normRel)',
    '    $bak = [System.IO.Path]::Combine($plan.backupDir, $normRel)',
    '    if (Test-Path -LiteralPath $dst) {',
    '      Copy-WithRetry $dst $bak',
    '      $backedUp += $rel',
    '    }',
    '    Copy-WithRetry $src $dst',
    '    $copied += $rel',
    '  }',
    '  foreach ($delRel in $plan.deletedPaths) {',
    '    $opIndex++',
    '    if ($hudSync) {',
    '      $hudSync.Pct = [Math]::Min(94, [int](15 + (79.0 * $opIndex / $totalOps)))',
    '      $hudSync.Status = "Limpiando archivos obsoletos ($opIndex/$totalOps)..."',
    '    }',
    '    $normDel = ($delRel -replace "/", "\\\\")',
    '    $target = [System.IO.Path]::Combine($plan.rootDir, $normDel)',
    '    if (Test-Path -LiteralPath $target) {',
    '      $bakDel = [System.IO.Path]::Combine($plan.backupDir, $normDel)',
    '      Copy-WithRetry $target $bakDel',
    '      $backedUp += $delRel',
    '      [System.IO.File]::Delete($target)',
    '    }',
    '  }',
    '  if ($hudSync) { $hudSync.Pct = 96; $hudSync.Status = "Actualizando manifiesto verificado..." }',
    '  Copy-WithRetry $plan.manifestStagingPath $plan.manifestDestPath',
    '} catch {',
    '  if ($hudSync) { $hudSync.Status = "Revirtiendo parche por seguridad..."; $hudSync.Done = $true }',
    '  try {',
    '    $errParent = [System.IO.Path]::GetDirectoryName([System.IO.Path]::GetDirectoryName($PlanPath))',
    '    $errLog = [System.IO.Path]::Combine($errParent, "last-delta-error.txt")',
    '    "$((Get-Date).ToString(\"o\")) $($_.Exception.Message)" | Out-File -LiteralPath $errLog -Encoding UTF8',
    '  } catch {}',
    '  foreach ($bRel in $backedUp) {',
    '    $normB = ($bRel -replace "/", "\\\\")',
    '    $bakFile = [System.IO.Path]::Combine($plan.backupDir, $normB)',
    '    $dstFile = [System.IO.Path]::Combine($plan.rootDir, $normB)',
    '    if (Test-Path -LiteralPath $bakFile) { try { Copy-WithRetry $bakFile $dstFile } catch {} }',
    '  }',
    '  throw',
    '} finally {',
    '  if ($hudSync -and -not $hudSync.Done) {',
    '    $hudSync.Pct = 100',
    '    $hudSync.Status = "Relanzando Alpha Genesis..."',
    '  }',
    '}',
    'if ($RelaunchExe -and (Test-Path -LiteralPath $RelaunchExe)) {',
    '  $workDir = [System.IO.Path]::GetDirectoryName($RelaunchExe)',
    '  Start-Process -FilePath $RelaunchExe -WorkingDirectory $workDir',
    '}',
    'if ($hudSync) {',
    '  Start-Sleep -Milliseconds 350',
    '  $hudSync.Done = $true',
    '  Start-Sleep -Milliseconds 150',
    '}',
    'if ($hudPs -and $hudHandle) { try { $hudPs.EndInvoke($hudHandle) | Out-Null; $hudPs.Dispose() } catch {} }',
    'if ($hudRunspace) { try { $hudRunspace.Close(); $hudRunspace.Dispose() } catch {} }',
    '$stageRoot = [System.IO.Path]::GetDirectoryName($PlanPath)',
    'try { Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue } catch {}'
  ].join('\r\n');
}

function escapeVbsDoubleQuoted(str) {
  return String(str || '').replace(/"/g, '""');
}

function launchDetachedDeltaApplier({
  psScriptPath,
  planPath,
  waitPid,
  relaunchExe,
  showHud = false,
  targetVersion = '',
  onLaunched
}) {
  if (process.platform !== 'win32') {
    throw new Error('Aplicador PowerShell delta solo soportado en Windows.');
  }

  const cleanRelaunch = String(relaunchExe || '').trim();
  const cleanVersion = String(targetVersion || '').replace(/[^0-9A-Za-z._-]/g, '').slice(0, 32);
  const psArgs = [
    'powershell.exe',
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-WindowStyle',
    'Hidden',
    '-File',
    `"${psScriptPath}"`,
    '-PlanPath',
    `"${planPath}"`,
    '-WaitPid',
    String(waitPid || 0)
  ];
  if (cleanRelaunch) {
    psArgs.push('-RelaunchExe', `"${cleanRelaunch}"`);
  }
  if (showHud) {
    psArgs.push('-ShowHud');
    if (cleanVersion) {
      psArgs.push('-TargetVersion', `"${cleanVersion}"`);
    }
  }
  const fullPsCmd = psArgs.join(' ');

  const finishOnce = (() => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (typeof onLaunched === 'function') {
        try {
          onLaunched();
        } catch {}
      }
    };
  })();

  const vbsPath = path.join(path.dirname(psScriptPath), 'launch-delta.vbs');
  const vbsBody = [
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run "${escapeVbsDoubleQuoted(fullPsCmd)}", 0, False`
  ].join('\r\n') + '\r\n';

  const runPowershellFallback = () => {
    try {
      const argItems = [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        psScriptPath,
        '-PlanPath',
        planPath,
        '-WaitPid',
        String(waitPid || 0),
        ...(cleanRelaunch ? ['-RelaunchExe', cleanRelaunch] : []),
        ...(showHud ? ['-ShowHud'] : []),
        ...(showHud && cleanVersion ? ['-TargetVersion', cleanVersion] : [])
      ]
        .map((a) => `'${String(a).replace(/'/g, "''")}'`)
        .join(', ');
      const fallback = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-Command',
          `Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(${argItems})`
        ],
        { detached: false, stdio: 'ignore', windowsHide: true }
      );
      fallback.once('exit', finishOnce);
      fallback.once('error', finishOnce);
    } catch {
      finishOnce();
    }
  };

  try {
    fs.writeFileSync(vbsPath, vbsBody, 'utf8');
    const launcher = spawn('wscript.exe', ['//B', '//Nologo', vbsPath], {
      detached: false,
      stdio: 'ignore',
      windowsHide: true
    });
    const guardTimer = setTimeout(finishOnce, 800);
    if (guardTimer.unref) guardTimer.unref();

    launcher.once('error', () => {
      clearTimeout(guardTimer);
      runPowershellFallback();
    });
    launcher.once('exit', (code) => {
      clearTimeout(guardTimer);
      if (typeof code === 'number' && code !== 0) {
        runPowershellFallback();
        return;
      }
      finishOnce();
    });
  } catch {
    runPowershellFallback();
  }

  return true;
}

function buildDeltaArtifacts({
  rootDir,
  outDir,
  version,
  writeRootManifest = true,
  writePayloadZip = true
}) {
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : {};
  const resolvedVersion = String(version || pkg.version || '0.1.0').replace(/^v/i, '');
  const engineHash = computeEngineHash(rootDir);
  const files = collectTrackedAppFiles(rootDir);
  const relNames = Object.keys(files).sort();

  let totalBytes = 0;
  for (const name of relNames) {
    totalBytes += files[name].size;
  }

  let payloadSize = 0;
  let payloadSha256 = '';
  fs.mkdirSync(outDir, { recursive: true });
  const zipOutPath = path.join(outDir, PAYLOAD_FILENAME);

  if (writePayloadZip) {
    const PizZip = require('pizzip');
    const zip = new PizZip();
    for (const rel of relNames) {
      zip.file(rel, fs.readFileSync(path.join(rootDir, rel)));
    }
    const zipBuffer = zip.generate({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });
    fs.writeFileSync(zipOutPath, zipBuffer);
    payloadSize = zipBuffer.length;
    payloadSha256 = sha256Buffer(zipBuffer);
  }

  const manifest = {
    schemaVersion: 1,
    version: resolvedVersion,
    generatedAt: new Date().toISOString(),
    engineHash,
    filesCount: relNames.length,
    totalBytes,
    payloadFile: PAYLOAD_FILENAME,
    ...(payloadSize > 0 ? { payloadSize, payloadSha256 } : {}),
    files
  };

  const manifestText = JSON.stringify(manifest, null, 2);
  const distManifestPath = path.join(outDir, MANIFEST_FILENAME);
  fs.writeFileSync(distManifestPath, manifestText, 'utf8');

  let rootManifestPath = null;
  if (writeRootManifest) {
    rootManifestPath = path.join(rootDir, MANIFEST_FILENAME);
    fs.writeFileSync(rootManifestPath, manifestText, 'utf8');
  }

  return {
    manifest,
    distManifestPath,
    rootManifestPath,
    zipOutPath: writePayloadZip ? zipOutPath : null
  };
}

module.exports = {
  MANIFEST_FILENAME,
  PAYLOAD_FILENAME,
  TRACKED_ROOT_DIRS,
  TRACKED_ROOT_FILES,
  normalizeRelPath,
  assertSafeRelativeAssetPath,
  shouldSkipTrackedFile,
  compareSemver,
  sha256Buffer,
  sha256File,
  computeEngineHash,
  collectTrackedAppFiles,
  readLocalManifest,
  planDeltaDiff,
  isInstallDirWritable,
  checkDeltaEligibility,
  downloadAndStageDelta,
  generatePowerShellApplierScript,
  launchDetachedDeltaApplier,
  buildDeltaArtifacts
};
