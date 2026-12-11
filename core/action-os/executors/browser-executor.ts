import { IActionExecutor, IAction } from '../contracts/types';

export class BrowserExecutor implements IActionExecutor {
  public executorId = 'browser';

  public async execute(action: IAction): Promise<any> {
    const { url, action: browserAction, selector, text } = action.parameters;

    // Simulación controlada del navegador sin dependencias pesadas de puppeteer
    console.log(`[BrowserExecutor] [Simulado] Navegando a: "${url || 'N/A'}", Acción: "${browserAction || 'visit'}"`);
    
    return {
      success: true,
      url: url || 'about:blank',
      title: 'Alpha Simulated Browser Page',
      htmlLength: 2048,
      screenshotPath: '/tmp/alpha_browser_screenshot.png',
      metadata: {
        selectorClicked: selector,
        textTyped: text
      }
    };
  }
}
