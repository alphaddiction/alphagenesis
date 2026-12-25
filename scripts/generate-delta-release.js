const path = require('path');
const { buildDeltaArtifacts } = require('../apps/desktop/main/delta-updater');

function main() {
  const args = new Set(process.argv.slice(2));
  const rootDir = path.resolve(__dirname, '..');
  const outDir = path.join(rootDir, 'dist');
  const manifestOnly = args.has('--manifest-only');
  const noRootManifest = args.has('--no-root-manifest');

  const out = buildDeltaArtifacts({
    rootDir,
    outDir,
    writeRootManifest: !noRootManifest,
    writePayloadZip: !manifestOnly
  });

  const payloadMb = out.manifest.payloadSize
    ? (out.manifest.payloadSize / (1024 * 1024)).toFixed(2)
    : '0.00';

  console.log(
    `[DeltaRelease] v${out.manifest.version} · ${out.manifest.filesCount} archivos rastreados (${(
      out.manifest.totalBytes /
      (1024 * 1024)
    ).toFixed(2)} MB sin comprimir) · payload zip: ${payloadMb} MB · engineHash=${out.manifest.engineHash}`
  );
}

main();
