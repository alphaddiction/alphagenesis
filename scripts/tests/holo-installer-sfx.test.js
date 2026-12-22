const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const {
  artifactBuildCompleted,
  buildHoloWrapperStub,
  assembleSfxExecutable,
  readSfxFooter,
  rebuildBlockMapAndUpdateInfo
} = require('../wrap-holo-installer');

async function runTests() {
  if (process.platform !== 'win32') {
    console.log('SKIPPED: Holo installer test requires Windows.');
    return;
  }

  const rootDir = path.resolve(__dirname, '../..');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-holo-sfx-test-'));

  try {
    // 1. Compilar stub Holo-HUD (usando fallback png->ico para probar también esa ruta)
    const stubExe = path.join(tmpDir, 'HoloStub.exe');
    buildHoloWrapperStub({
      rootDir,
      version: '0.1.3-test',
      outExePath: stubExe
    });
    assert.ok(fs.existsSync(stubExe), 'HoloStub.exe debe existir');

    // 2. Compilar un payload nativo mínimo que capture argumentos y devuelva código 42
    const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
    const markerFile = path.join(tmpDir, 'captured-args.txt');
    const payloadCs = path.join(tmpDir, 'MockPayload.cs');
    const payloadExe = path.join(tmpDir, 'MockPayload.exe');
    fs.writeFileSync(
      payloadCs,
      [
        'using System;',
        'using System.IO;',
        'public static class MockPayload {',
        '  public static int Main(string[] args) {',
        `    File.WriteAllText("${markerFile.replace(/\\/g, '\\\\')}", string.Join(" ", args));`,
        '    return 42;',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );
    execFileSync(cscPath, ['/nologo', '/target:exe', `/out:${payloadExe}`, payloadCs], { stdio: 'pipe' });

    // 3. Ensamblar ejecutable SFX final + verificar pie ALPHASFX
    const wrappedExe = path.join(tmpDir, 'Alpha-Setup-0.1.3-test.exe');
    assembleSfxExecutable(stubExe, payloadExe, wrappedExe);
    const footer = readSfxFooter(wrappedExe);
    assert.ok(footer, 'El ejecutable ensamblado debe tener pie ALPHASFX válido');
    assert.equal(footer.payloadOffset, fs.statSync(stubExe).size);
    assert.equal(footer.payloadLength, fs.statSync(payloadExe).size);

    // 4. Regenerar .blockmap y updateInfo sha512/size
    const updateInfo = {};
    const updated = await rebuildBlockMapAndUpdateInfo(wrappedExe, updateInfo);
    const expectedHash = crypto.createHash('sha512').update(fs.readFileSync(wrappedExe)).digest('base64');
    assert.equal(updated.sha512, expectedHash, 'SHA-512 en updateInfo debe coincidir exactamente');
    assert.equal(updated.size, fs.statSync(wrappedExe).size);
    assert.ok(fs.existsSync(`${wrappedExe}.blockmap`), 'Debe haberse generado el archivo .blockmap');

    // 5. Ejecutar passthrough silencioso (--updated /S --force-run) como lo lanza autoUpdater
    let capturedExitCode = 0;
    try {
      execFileSync(wrappedExe, ['--updated', '/S', '--force-run'], { stdio: 'pipe' });
    } catch (err) {
      capturedExitCode = err.status;
    }
    assert.equal(capturedExitCode, 42, 'Debe propagar el código de salida del payload NSIS');
    assert.ok(fs.existsSync(markerFile), 'El payload embebido debe haberse extraído y ejecutado');
    assert.equal(fs.readFileSync(markerFile, 'utf8').trim(), '--updated /S --force-run');

    // 6. Probar el hook completo artifactBuildCompleted simulando salida NSIS (sin EXDEV)
    const hookDistDir = path.join(tmpDir, 'dist-hook');
    fs.mkdirSync(hookDistDir, { recursive: true });
    const hookExePath = path.join(hookDistDir, 'Alpha-Setup-0.1.3-hook.exe');
    fs.copyFileSync(payloadExe, hookExePath);
    const hookUpdateInfo = {};
    await artifactBuildCompleted({
      file: hookExePath,
      target: { name: 'nsis' },
      packager: { appInfo: { version: '0.1.3' } },
      updateInfo: hookUpdateInfo
    });
    assert.ok(readSfxFooter(hookExePath), 'artifactBuildCompleted debe envolver el .exe NSIS con pie ALPHASFX');
    assert.ok(fs.existsSync(`${hookExePath}.blockmap`), 'artifactBuildCompleted debe generar .blockmap');
    assert.ok(hookUpdateInfo.sha512 && hookUpdateInfo.size > fs.statSync(payloadExe).size, 'Debe actualizar updateInfo');

    console.log('ALL HOLO-HUD SFX INSTALLER TESTS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
