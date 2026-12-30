export type DiagnosticSeverity = 'warn' | 'error' | 'fatal';

export type DiagnosticSource =
  | 'electron-main'
  | 'brain-os'
  | 'action-os'
  | 'voice'
  | 'google'
  | 'notion'
  | 'office'
  | 'gateway'
  | 'renderer'
  | 'other';

export interface IDiagnosticEntry {
  id: string;
  timestamp: string;
  severity: DiagnosticSeverity;
  source: DiagnosticSource;
  code?: string;
  message: string;
  stack?: string;
  context?: Record<string, string | number | boolean>;
  appVersion: string;
  platform: string;
  arch: string;
  deviceId?: string;
  deviceName?: string;
  sentToCloud?: boolean;
}

export interface IDiagnosticRecordInput {
  severity: DiagnosticSeverity;
  source: DiagnosticSource;
  code?: string;
  message: string;
  stack?: string;
  context?: Record<string, string | number | boolean>;
  skipCloudUpload?: boolean;
}

export interface IDiagnosticsRuntimeSnapshot {
  cloudGatewayUrl: string;
  cloudGatewayToken: string;
  telemetryConsentGranted: boolean;
  appVersion: string;
  deviceId?: string;
  deviceName?: string;
}
