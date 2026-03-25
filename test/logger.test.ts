import { describe, it, expect, vi } from 'vitest';
import { Logger } from '../src/shared/logger.js';

describe('Logger', () => {
  it('emits info messages via console.log', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const log = new Logger({ component: 'Test' });
    log.info('hello');
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0][0]).toContain('[Test]');
    expect(spy.mock.calls[0][0]).toContain('hello');
    spy.mockRestore();
  });

  it('emits warn messages via console.warn', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = new Logger({ component: 'Test' });
    log.warn('caution');
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0][0]).toContain('caution');
    spy.mockRestore();
  });

  it('emits error messages via console.error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = new Logger({ component: 'Test' });
    log.error('fail');
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0][0]).toContain('fail');
    spy.mockRestore();
  });

  it('includes structured data in output', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const log = new Logger({ component: 'Test' });
    log.info('hello', { key: 'value' });
    expect(spy.mock.calls[0][0]).toContain('"key":"value"');
    spy.mockRestore();
  });

  it('filters by minimum level', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const log = new Logger({ component: 'Test', level: 'warn' });
    log.debug('nope');
    log.info('nope');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    log.warn('yes');
    expect(warnSpy).toHaveBeenCalledOnce();
    warnSpy.mockRestore();
  });

  it('setLevel changes minimum level at runtime', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const log = new Logger({ component: 'Test', level: 'error' });
    log.info('hidden');
    expect(spy).not.toHaveBeenCalled();

    log.setLevel('info');
    log.info('visible');
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('child creates sub-component logger', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const parent = new Logger({ component: 'Parent' });
    const child = parent.child('Child');
    child.info('msg');
    expect(spy.mock.calls[0][0]).toContain('[Parent:Child]');
    spy.mockRestore();
  });

  it('includes ISO timestamp', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const log = new Logger({ component: 'Test' });
    log.info('msg');
    // ISO timestamps start with a year like 2026-
    expect(spy.mock.calls[0][0]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    spy.mockRestore();
  });
});
