/**
 * Contratos MCP (Model Context Protocol JSON-RPC 2.0) para conectar Alpha con servidores locales
 * y con el puente de Visual Studio Code sin exponer secretos fuera de loopback.
 */

export interface IMcpToolInputSchema {
  type: 'object';
  properties?: Record<string, any>;
  required?: string[];
}

export interface IMcpToolDescriptor {
  name: string;
  description?: string;
  inputSchema?: IMcpToolInputSchema;
}

export interface IMcpContentItem {
  type: 'text' | 'image' | 'resource' | string;
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface IMcpToolCallResult {
  content: IMcpContentItem[];
  structuredContent?: unknown;
  isError?: boolean;
}

export type McpTransportConfig =
  | {
      type: 'http-loopback';
      url: string;
      bearerToken?: string;
      timeoutMs?: number;
    }
  | {
      type: 'stdio';
      command: string;
      args?: string[];
      cwd?: string;
      timeoutMs?: number;
    };

export interface IVscodeRuntimeDescriptor {
  protocol: string;
  host: string;
  port: number;
  url: string;
  token: string;
  pid: number;
  workspaceFolders: string[];
  openFiles?: string[];
  activeFile?: string;
  startedAt: string;
  updatedAt: string;
}

export interface IVscodeBridgeStatus {
  ok: boolean;
  configured: boolean;
  enabled: boolean;
  autoTypecheck?: boolean;
  connected: boolean;
  extensionInstalled: boolean;
  extensionPath: string;
  url: string;
  tokenPreview: string;
  pid?: number;
  workspaceFolders: string[];
  openFiles?: string[];
  activeFile?: string;
  activeLanguage?: string;
  cursorLine?: number;
  cursorColumn?: number;
  isDirty?: boolean;
  diagnosticsCount?: number;
  tools: string[];
  error?: string;
}
