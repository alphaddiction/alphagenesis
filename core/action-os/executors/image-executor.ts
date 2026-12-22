import * as fs from 'fs';
import * as path from 'path';
import { IActionExecutor, IAction } from '../contracts/types';
import { googleAIProvider } from '../../ai-provider-os';
import { resolveSafeWorkspacePath } from '../../security-os/path-guard';
import { DEFAULT_IMAGE_MODEL } from '../../../shared/plans-config';

export class ImageExecutor implements IActionExecutor {
  public executorId = 'image';

  public async execute(action: IAction): Promise<any> {
    const params = action.parameters || {};
    const operation = params.operation || 'create';
    if (operation !== 'create') {
      throw new Error(`Operación de imagen no soportada: ${operation}`);
    }

    const prompt = String(params.prompt || '').trim();
    if (!prompt) {
      throw new Error('Debes proporcionar un prompt descriptivo para generar la imagen.');
    }

    const workspacePath = String(params.workspacePath || action.workspaceId || process.cwd());
    const authorizedRoots = Array.isArray(params.authorizedRoots) ? params.authorizedRoots : undefined;
    const rawOutput = String(params.outputPath || `alpha_imagen_${Date.now()}.png`).trim();
    const aspectRatio = String(params.aspectRatio || '1:1').trim();
    const model = String(params.model || DEFAULT_IMAGE_MODEL).trim();

    const safeOut = resolveSafeWorkspacePath({
      targetPath: rawOutput,
      workspacePath,
      authorizedRoots,
      operation: 'write'
    });

    const generated = await googleAIProvider.generateImage(prompt, { model, aspectRatio });
    const ext = generated.mimeType.includes('jpeg') || generated.mimeType.includes('jpg') ? '.jpg' : '.png';
    const finalPath = /\.(png|jpg|jpeg|webp)$/i.test(safeOut.canonicalPath)
      ? safeOut.canonicalPath
      : `${safeOut.canonicalPath}${ext}`;

    const parentDir = path.dirname(finalPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }

    const buffer = Buffer.from(generated.base64Data, 'base64');
    fs.writeFileSync(finalPath, buffer);

    return {
      outputPath: finalPath,
      mimeType: generated.mimeType,
      bytes: buffer.length,
      model: generated.model,
      latencyMs: generated.latencyMs,
      caption: generated.caption,
      remainingWeeklyImages: generated.remainingWeeklyImages,
      base64: generated.base64Data
    };
  }
}
