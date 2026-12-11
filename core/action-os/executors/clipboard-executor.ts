import { IActionExecutor, IAction } from '../contracts/types';

export class ClipboardExecutor implements IActionExecutor {
  public executorId = 'clipboard';

  private mockClipboardContent = '';

  public async execute(action: IAction): Promise<any> {
    const { operation, text } = action.parameters;

    if (operation === 'copy') {
      this.mockClipboardContent = text || '';
      return { success: true, textCopied: this.mockClipboardContent };
    } else if (operation === 'paste') {
      return { text: this.mockClipboardContent };
    } else {
      throw new Error(`[ClipboardExecutor] Operación de portapapeles no soportada: "${operation}"`);
    }
  }
}
export const clipboardExecutor = new ClipboardExecutor();
