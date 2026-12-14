/**
 * The app's typed view of Core's methods (ARCHITECTURE 4.1). Each method is declared once with
 * zod schemas; tools/method-inventory checks every name against Core's dispatch tables.
 */
import type { z } from "zod";
import { timeoutFor } from "../timeouts";

export interface MethodMeta {
  /** Overrides the family timeout. `null` means none. */
  timeoutMs?: number | null;
  /** A mutating call gets a request_id so a retry is never applied twice (FEATURES X4). */
  mutating?: boolean;
  /** Only works on Core's own computer (the host); remote devices hide it. */
  hostOnly?: boolean;
  /**
   * Its schema drops what the app must never keep (paths, targets, sources). A result that
   * doesn't match then fails, even in production, instead of passing Core's raw answer on.
   */
  strips?: boolean;
}

export interface MethodDef<P extends z.ZodType = z.ZodType, R extends z.ZodType = z.ZodType> {
  name: string;
  params: P;
  result: R;
  meta: MethodMeta;
}

/**
 * Filled by declaration merging: `interface Methods { "ping": MethodDef<…> }`. The marker key
 * keeps the base interface non-empty (no lint waiver) and is never a method name.
 */
export interface Methods {
  readonly __methods?: never;
}
export type MethodName = Exclude<Extract<keyof Methods, string>, "__methods">;
export type ParamsOf<M extends MethodName> = Methods[M] extends MethodDef<infer P> ? z.input<P> : never;
export type ResultOf<M extends MethodName> = Methods[M] extends MethodDef<z.ZodType, infer R> ? z.output<R> : never;

const table = new Map<string, MethodDef>();

export function defineMethod<P extends z.ZodType, R extends z.ZodType>(
  name: string,
  params: P,
  result: R,
  meta: MethodMeta = {},
): MethodDef<P, R> {
  if (table.has(name)) throw new Error(`method ${name} is already declared`);
  const timeoutMs = meta.timeoutMs !== undefined ? meta.timeoutMs : timeoutFor(name);
  const def = { name, params, result, meta: { ...meta, timeoutMs } };
  table.set(name, def);
  return def;
}

export const methodDef = (name: string): MethodDef | undefined => table.get(name);
export const methodMeta = (name: string): MethodMeta | undefined => table.get(name)?.meta;
export const methodNames = (): string[] => [...table.keys()];
