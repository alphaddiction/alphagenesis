import { sharedActionRegistry } from './registry/action-registry';
import { actionService } from './services/action-service';
import { FilesystemExecutor } from './executors/filesystem-executor';
import { ShellExecutor } from './executors/shell-executor';
import { BrowserExecutor } from './executors/browser-executor';
import { NotificationExecutor } from './executors/notification-executor';
import { ClipboardExecutor } from './executors/clipboard-executor';
import { ScreenCaptureExecutor } from './executors/screen-capture-executor';
import { NotionExecutor } from './executors/notion-executor';
import { GoogleWorkspaceExecutor } from './executors/google-workspace-executor';
import { OfficeExecutor } from './executors/office-executor';
import { ImageExecutor } from './executors/image-executor';
import { DiscordExecutor } from './executors/discord-executor';
import { WhatsAppExecutor } from './executors/whatsapp-executor';
import { DesktopUiPilotExecutor } from './executors/desktop-ui-pilot';
import { serviceRegistry } from '../genesis-core/service-registry';

// Exportaciones de contratos, tipos y servicios
export * from './contracts/types';
export * from './entities/action';
export * from './registry/action-registry';
export * from './services/action-service';
export * from './bridge/action-tool-bridge';

export const actionRegistry = sharedActionRegistry;

// Registrar autodescubrimiento de ejecutores concretos sobre el registro compartido
if (actionRegistry.listExecutors().length === 0) {
  actionRegistry.register(new FilesystemExecutor());
  actionRegistry.register(new ShellExecutor());
  actionRegistry.register(new BrowserExecutor());
  actionRegistry.register(new NotificationExecutor());
  actionRegistry.register(new ClipboardExecutor());
  actionRegistry.register(new ScreenCaptureExecutor());
  actionRegistry.register(new NotionExecutor());
  actionRegistry.register(new GoogleWorkspaceExecutor());
  actionRegistry.register(new OfficeExecutor());
  actionRegistry.register(new ImageExecutor());
  actionRegistry.register(new DiscordExecutor());
  actionRegistry.register(new WhatsAppExecutor());
  actionRegistry.register(new DesktopUiPilotExecutor());
}

// Registrar ActionService en el registro de servicios global de Genesis Core
serviceRegistry.register('core:action-os', actionService);

console.log('[ActionOS] Central Action OS service initialized and executors successfully registered.');
export const actionOS = actionService;
