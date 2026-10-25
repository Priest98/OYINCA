import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';

/**
 * Correlation for publishing (resilience audit F13). One publish pass gets a
 * `pass` id; each publish attempt inside it gets an `attempt` id made from
 * the target id and its claim token (claimedAt), which already uniquely
 * identifies an attempt (see the fencing rule in engine/CONTEXT.md). Every
 * log line the PublishingService writes while handling that attempt carries
 * both, so one search in the logs shows request -> pass -> claim -> TikTok
 * call -> outcome. Uses Node's AsyncLocalStorage: no signatures change and
 * nothing is stored in the database.
 */
export interface PublishTrace {
  pass?: string;
  post?: string;
  attempt?: string;
}

const store = new AsyncLocalStorage<PublishTrace>();

export function newPassId(): string {
  return `pass_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
}

export function attemptId(targetId: string, claimedAt: Date): string {
  return `${targetId.slice(0, 8)}.${claimedAt.getTime().toString(36)}`;
}

export const publishTrace = {
  /** Runs `fn` with these fields added to the current trace (a nested scope never leaks out). */
  run<T>(fields: PublishTrace, fn: () => T): T {
    return store.run({ ...store.getStore(), ...fields }, fn);
  },
  /** Adds fields once they are known inside the current scope, e.g. the attempt after claiming. */
  set(fields: PublishTrace): void {
    const current = store.getStore();
    if (current) Object.assign(current, fields);
  },
  current(): PublishTrace | undefined {
    return store.getStore();
  },
  /** "[pass=… post=… attempt=…] " for the current scope, or "" outside one. */
  label(): string {
    const t = store.getStore();
    if (!t) return '';
    const parts = (['pass', 'post', 'attempt'] as const).filter((k) => t[k]).map((k) => `${k}=${t[k]}`);
    return parts.length ? `[${parts.join(' ')}] ` : '';
  },
};

/** A Nest Logger that prefixes every message with the current publish trace. */
export class TracedLogger extends Logger {
  log(message: any, ...rest: any[]) { super.log(prefix(message), ...(rest as [])); }
  warn(message: any, ...rest: any[]) { super.warn(prefix(message), ...(rest as [])); }
  error(message: any, ...rest: any[]) { super.error(prefix(message), ...(rest as [])); }
}

function prefix(message: unknown): unknown {
  return typeof message === 'string' ? `${publishTrace.label()}${message}` : message;
}
