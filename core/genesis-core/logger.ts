import { ILogger, LogLevel } from './types';

export class Logger implements ILogger {
  private static instance: Logger;

  private constructor() {}

  public static getInstance(): Logger {
    if (!Logger.instance) {
      Logger.instance = new Logger();
    }
    return Logger.instance;
  }

  private formatMessage(level: LogLevel, context: string, message: string): string {
    const timestamp = new Date().toISOString();
    return `[${timestamp}] [${level.toUpperCase()}] [${context}] ${message}`;
  }

  debug(context: string, message: string, ...args: any[]): void {
    console.log(this.formatMessage(LogLevel.Debug, context, message), ...args);
  }

  info(context: string, message: string, ...args: any[]): void {
    console.info(this.formatMessage(LogLevel.Info, context, message), ...args);
  }

  warn(context: string, message: string, ...args: any[]): void {
    console.warn(this.formatMessage(LogLevel.Warning, context, message), ...args);
  }

  error(context: string, message: string, ...args: any[]): void {
    console.error(this.formatMessage(LogLevel.Error, context, message), ...args);
  }

  critical(context: string, message: string, ...args: any[]): void {
    const formatted = this.formatMessage(LogLevel.Critical, context, message);
    console.error(`🚨 ALERT: ${formatted}`, ...args);
  }
}

export const logger = Logger.getInstance();
