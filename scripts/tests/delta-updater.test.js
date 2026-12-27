const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  MANIFEST_FILENAME,
  PAYLOAD_FILENAME,
  assertSafeRelativeAssetPath,
  buildDeltaArtifacts,
  checkDeltaEligibility,
  compareSemver,
  computeEngineHash,
  downloadAndStageDelta,
  planDeltaDiff
} = require('../../apps/desktop/main/delta-updater');
const { AppAutoUpdater } = require('../../apps/desktop/main/app-auto-updater');

function writeTree(baseDir, map) {
  for (const [rel, content] of Object.entries(map)) {
    const abs = path.join(baseDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-delta-test-'));
  try {
    // 1. Validar guardas de seguridad de rutas y comparador semver
    assert.equal(compareSemver('0.1.17', '0.1.16'), 1);
    assert.equal(compareSemver('v0.1.16', '0.1.16'), 0);
    assert.equal(compareSemver('0.1.15', '0.1.16'), -1);
    assert.throws(() => assertSafeRelativeAssetPath('../secret.txt'), /insegura/i);
    assert.throws(() => assertSafeRelativeAssetPath('C:\\Windows\\win.ini'), /insegura/i);
    assert.throws(() => assertSafeRelativeAssetPath('.env.local'), /fuera/i);

    // 2. Crear instalación base v0.1.16 (con archivo sin cambios, otro que cambiará y uno que desaparecerá)
    const installDir = path.join(tmpDir, 'installed-v16');
    const sourceV17 = path.join(tmpDir, 'source-v17');
    const distV17 = path.join(tmpDir, 'dist-v17');
    const stagingDir = path.join(tmpDir, 'staging');

    const basePkg = {
      name: 'alpha-genesis',
      version: '0.1.16',
      dependencies: { next: '16.1.6', pizzip: '^3.3.0' },
      devDependencies: { electron: '^41.7.1' }
    };

    writeTree(installDir, {
      'package.json': JSON.stringify(basePkg, null, 2),
      'prisma/schema.prisma': 'datasource db { provider = "sqlite" }',
      'apps/desktop/main.js': '// unchanged launcher',
      'core/action-os/discord/discord-gateway-bot.ts': 'export const VER = 16;',
      'core/action-os/discord/old-helper.ts': 'export const REMOVE_ME = true;',
      'public/logo-untouched.txt': 'STATIC_ASSET_OK',
      '.next/BUILD_ID': 'build-16'
    });
    const baseBuildResult = buildDeltaArtifacts({
      rootDir: installDir,
      outDir: path.join(tmpDir, 'dist-v16'),
      writeRootManifest: true,
      writePayloadZip: false
    });
    const untouchedPath = path.join(installDir, 'public/logo-untouched.txt');
    const untouchedStatBefore = fs.statSync(untouchedPath);

    // 3. Crear release v0.1.17: misma base de dependencias (mismo engineHash), solo cambia Discord, BUILD_ID y añade archivo nuevo
    const pkgV17 = { ...basePkg, version: '0.1.17' };
    writeTree(sourceV17, {
      'package.json': JSON.stringify(pkgV17, null, 2),
      'prisma/schema.prisma': 'datasource db { provider = "sqlite" }',
      'apps/desktop/main.js': '// unchanged launcher',
      'core/action-os/discord/discord-gateway-bot.ts': 'export const VER = 17;',
      'core/action-os/discord/discord-new-feature.ts': 'export const NEW_FEATURE = true;',
      'public/logo-untouched.txt': 'STATIC_ASSET_OK',
      '.next/BUILD_ID': 'build-17'
    });
    const releaseV17 = buildDeltaArtifacts({
      rootDir: sourceV17,
      outDir: distV17,
      writeRootManifest: true,
      writePayloadZip: true
    });

    assert.equal(
      releaseV17.manifest.engineHash,
      baseBuildResult.manifest.engineHash,
      'Cambiar solo código TS/UI/version NO debe cambiar engineHash'
    );

    const diff = planDeltaDiff(installDir, releaseV17.manifest);
    assert.deepEqual(
      diff.changedPaths.sort(),
      [
        '.next/BUILD_ID',
        'core/action-os/discord/discord-gateway-bot.ts',
        'core/action-os/discord/discord-new-feature.ts',
        'package.json'
      ],
      'Solo debe planear actualizar los 4 archivos modificados/nuevos'
    );
    assert.equal(diff.unchangedCount, 2, 'apps/desktop/main.js y public/logo-untouched.txt no deben reescribirse');
    assert.deepEqual(diff.deletedPaths, ['core/action-os/discord/old-helper.ts']);

    // 4. Probar AppAutoUpdater completo contra servidor HTTP simulado (check -> download -> PowerShell applier)
    const feedUrl = 'https://updates.test.local/latest/download';
    const mockFetch = async (url) => {
      if (url === `${feedUrl}/${MANIFEST_FILENAME}`) {
        return new Response(fs.readFileSync(releaseV17.distManifestPath), { status: 200 });
      }
      if (url === `${feedUrl}/${PAYLOAD_FILENAME}`) {
        return new Response(fs.readFileSync(releaseV17.zipOutPath), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    };

    const updater = new AppAutoUpdater();
    updater.setTestHooks({
      fetch: mockFetch,
      rootDir: installDir,
      stagingDir,
      isPackaged: true,
      currentVersion: '0.1.16'
    });

    const checkState = await updater.checkForUpdates(feedUrl);
    assert.equal(checkState.status, 'available');
    assert.equal(checkState.mode, 'delta');
    assert.equal(checkState.availableVersion, '0.1.17');

    const dlState = await updater.downloadUpdate();
    assert.equal(dlState.status, 'downloaded');
    assert.equal(dlState.mode, 'delta');
    assert.ok(dlState.deltaSummary.includes('4 archivo(s)'));
    assert.ok(updater.stagedDelta && fs.existsSync(updater.stagedDelta.planPath));

    // Ejecutar el script PowerShell real sobre installDir (sin waitPid ni relaunchExe para probarlo en el acto)
    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          updater.stagedDelta.psScriptPath,
          '-PlanPath',
          updater.stagedDelta.planPath,
          '-WaitPid',
          '0'
        ],
        { stdio: 'pipe' }
      );

      assert.equal(
        fs.readFileSync(path.join(installDir, 'core/action-os/discord/discord-gateway-bot.ts'), 'utf8'),
        'export const VER = 17;'
      );
      assert.equal(
        fs.readFileSync(path.join(installDir, 'core/action-os/discord/discord-new-feature.ts'), 'utf8'),
        'export const NEW_FEATURE = true;'
      );
      assert.equal(
        fs.existsSync(path.join(installDir, 'core/action-os/discord/old-helper.ts')),
        false,
        'Archivos obsoletos deben borrarse al aplicar delta'
      );
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(installDir, 'package.json'), 'utf8')).version,
        '0.1.17'
      );
      assert.equal(
        fs.statSync(untouchedPath).mtimeMs,
        untouchedStatBefore.mtimeMs,
        'Archivo sin cambios NO debe ni tocarse en disco (misma mtimeMs)'
      );
      const nextCheck = await checkDeltaEligibility({
        feedUrl,
        currentVersion: '0.1.17',
        rootDir: installDir,
        fetchOverride: mockFetch
      });
      assert.equal(nextCheck.upToDate, true);
    }

    // 5. Cambio de dependencia o schema -> engineHash cambia -> cae limpiamente a modo full (NSIS)
    const dirWithNewDep = path.join(tmpDir, 'source-v18-dep');
    writeTree(dirWithNewDep, {
      'package.json': JSON.stringify(
        {
          ...pkgV17,
          version: '0.1.18',
          dependencies: { ...pkgV17.dependencies, 'new-lib': '^1.0.0' }
        },
        null,
        2
      ),
      'prisma/schema.prisma': 'datasource db { provider = "sqlite" }',
      '.next/BUILD_ID': 'build-18'
    });
    const rel18 = buildDeltaArtifacts({
      rootDir: dirWithNewDep,
      outDir: path.join(tmpDir, 'dist-v18'),
      writeRootManifest: false,
      writePayloadZip: true
    });
    assert.notEqual(rel18.manifest.engineHash, computeEngineHash(installDir));
    const eligibilityV18 = await checkDeltaEligibility({
      feedUrl: 'https://updates.test.local/v18',
      currentVersion: '0.1.17',
      rootDir: installDir,
      fetchOverride: async () => new Response(JSON.stringify(rel18.manifest), { status: 200 })
    });
    assert.equal(eligibilityV18.eligible, false);
    assert.equal(eligibilityV18.reason, 'engine_hash_changed');

    // 6. Paquete zip manipulado (SHA-256 inválido) -> rechaza antes de aplicar
    await assert.rejects(
      () =>
        downloadAndStageDelta({
          feedUrl,
          remoteManifest: {
            ...releaseV17.manifest,
            version: '0.1.19',
            payloadSha256: '0'.repeat(64)
          },
          rootDir: installDir,
          stagingRootDir: stagingDir,
          fetchOverride: mockFetch
        }),
      /Verificación SHA-256/i
    );

    // 7. Simular entorno real electron-builder (sin devDependencies, sin node_modules/electron, schema CRLF vs LF)
    const ciRepoDir = path.join(tmpDir, 'ci-repo');
    const packagedInstallDir = path.join(tmpDir, 'packaged-installed');
    writeTree(ciRepoDir, {
      'package.json': JSON.stringify(basePkg, null, 2),
      'node_modules/electron/package.json': JSON.stringify({ name: 'electron', version: '41.7.1' }),
      'prisma/schema.prisma': 'datasource db {\n  provider = "sqlite"\n}\n',
      'apps/desktop/main.js': '// v17'
    });
    const ciBuild = buildDeltaArtifacts({
      rootDir: ciRepoDir,
      outDir: path.join(tmpDir, 'ci-dist'),
      writeRootManifest: false,
      writePayloadZip: false
    });

    const strippedPkg = {
      name: 'alpha-genesis',
      version: '0.1.15',
      dependencies: basePkg.dependencies
    };
    writeTree(packagedInstallDir, {
      'package.json': JSON.stringify(strippedPkg, null, 2),
      'prisma/schema.prisma': 'datasource db {\r\n  provider = "sqlite"\r\n}\r\n',
      'apps/desktop/main.js': '// v15'
    });

    const parityCheck = await checkDeltaEligibility({
      feedUrl: 'https://updates.test.local/parity',
      currentVersion: '0.1.15',
      rootDir: packagedInstallDir,
      electronVersion: '41.7.1',
      fetchOverride: async () => new Response(JSON.stringify(ciBuild.manifest), { status: 200 })
    });
    assert.equal(parityCheck.eligible, true, 'App empaquetada sin devDependencies y con schema CRLF debe usar delta');

    console.log('ALL INCREMENTAL DELTA UPDATER TESTS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('DELTA UPDATER TEST FAILED:', err);
  process.exit(1);
});
