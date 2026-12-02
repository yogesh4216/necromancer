import { z } from 'zod';
import type { BehaviouralSpec, ParamType } from './spec-schemas.js';

/**
 * Global seed for the soul. Everything deterministic flows from here:
 * each property's seed is SOUL_SEED + propertyIndex, recorded in the
 * descriptor AND the snapshot, so the resurrected code is exercised by
 * exactly the same input sequences.
 */
export const SOUL_SEED = 424242;

export const PROPERTY_RUNS = 50;

/** Arbitrary vocabulary understood by the sandbox soul-runner. */
export const arbitraryKindSchema = z.enum([
  'string',
  'integer',
  'number',
  'boolean',
  'stringArray',
  'numberArray',
  'dateString',
  'json',
]);
export type ArbitraryKind = z.infer<typeof arbitraryKindSchema>;

const PARAM_TYPE_TO_KIND: Record<ParamType, ArbitraryKind> = {
  string: 'string',
  number: 'number',
  integer: 'integer',
  boolean: 'boolean',
  'string[]': 'stringArray',
  'number[]': 'numberArray',
  object: 'json',
  'date-string': 'dateString',
  any: 'json',
};

export function arbitraryKindFor(t: ParamType): ArbitraryKind {
  return PARAM_TYPE_TO_KIND[t];
}

export const propertySpecDescriptorSchema = z.object({
  id: z.string(),
  functionName: z.string(),
  params: z
    .array(
      z.object({
        name: z.string(),
        kind: arbitraryKindSchema,
      }),
    )
    .max(12),
  returnType: arbitraryKindSchema,
  propertySeed: z.number().int().nonnegative(),
  notes: z.array(z.string()).default([]),
});
export type PropertySpecDescriptor = z.infer<typeof propertySpecDescriptorSchema>;

export const propertyDescriptorSchema = z.object({
  seed: z.number().int().nonnegative(),
  numRuns: z.number().int().positive().max(500),
  packageName: z.string(),
  version: z.string(),
  entryPoint: z.string(),
  properties: z.array(propertySpecDescriptorSchema).min(1).max(50),
});
export type PropertyDescriptor = z.infer<typeof propertyDescriptorSchema>;

/**
 * Pure transform: behavioural spec → property descriptor.
 * No code generation, only data — this is what makes old/new runs comparable.
 */
export function buildPropertyDescriptor(spec: BehaviouralSpec): PropertyDescriptor {
  return {
    seed: SOUL_SEED,
    numRuns: PROPERTY_RUNS,
    packageName: spec.package,
    version: spec.version,
    entryPoint: spec.entryPoint,
    properties: spec.functions.map((fn, index) => ({
      id: `prop-${index}-${fn.name}`,
      functionName: fn.name,
      params: fn.params.map((p) => ({
        name: p.name,
        kind: arbitraryKindFor(p.type),
      })),
      returnType: arbitraryKindFor(fn.returns.type),
      propertySeed: SOUL_SEED + index,
      notes: fn.edgeCases,
    })),
  };
}
