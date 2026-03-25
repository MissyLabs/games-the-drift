/**
 * Structured logger for The Drift.
 *
 * Provides consistent, timestamped, level-filtered log output with
 * a component prefix. Uses console methods under the hood so output
 * goes to the same destinations as before, but adds structure and
 * filtering without external dependencies.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

/** Logger configuration. */
export interface LoggerOptions {
  /** Component name shown in the prefix (e.g. "DriftHost"). */
  component: string;
  /** Minimum level to emit. Defaults to "info". */
  level?: LogLevel;
}

/**
 * A simple structured logger with component prefix and level filtering.
 *
 * @example
 * ```ts
 * const log = new Logger({ component: 'DriftHost' });
 * log.info('Game started', { seed: 'abc...' });
 * // 2026-03-25T12:00:00.000Z [DriftHost] Game started {"seed":"abc..."}
 * ```
 */
export class Logger {
  private readonly component: string;
  private minLevel: LogLevel;

  constructor(options: LoggerOptions) {
    this.component = options.component;
    this.minLevel = options.level ?? 'info';
  }

  /** Change the minimum log level at runtime. */
  setLevel(level: LogLevel): void {
    this.minLevel = level;
  }

  getLevel(): LogLevel {
    return this.minLevel;
  }

  debug(message: string, data?: Record<string, unknown>): void {
    this.emit('debug', message, data);
  }

  info(message: string, data?: Record<string, unknown>): void {
    this.emit('info', message, data);
  }

  warn(message: string, data?: Record<string, unknown>): void {
    this.emit('warn', message, data);
  }

  error(message: string, data?: Record<string, unknown>): void {
    this.emit('error', message, data);
  }

  /** Create a child logger with a sub-component prefix. */
  child(subComponent: string): Logger {
    return new Logger({
      component: `${this.component}:${subComponent}`,
      level: this.minLevel,
    });
  }

  private emit(level: LogLevel, message: string, data?: Record<string, unknown>): void {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[this.minLevel]) return;

    const timestamp = new Date().toISOString();
    const prefix = `${timestamp} [${this.component}]`;
    const suffix = data ? ' ' + JSON.stringify(data) : '';
    const line = `${prefix} ${message}${suffix}`;

    switch (level) {
      case 'debug':
      case 'info':
        console.log(line);
        break;
      case 'warn':
        console.warn(line);
        break;
      case 'error':
        console.error(line);
        break;
    }
  }
}
