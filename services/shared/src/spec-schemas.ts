import { z } from 'zod';

/** The parameter vocabulary the LLM may use in a behavioural spec. */
export const paramTypeSchema = z.enum([
  'string',
  'number',
  'integer',
  'boolean',
  'string[]',
  'number[]',
  'object',
  'date-string',
  'any',
]);
export type ParamType = z.infer<typeof paramTypeSchema>;

export const functionSpecSchema = z.object({
  name: z.string().min(1).max(200),
  purpose: z.string().min(1),
  params: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        type: paramTypeSchema,
        description: z.string().optional(),
      }),
    )
    .max(12)
    .default([]),
  returns: z.object({
    type: paramTypeSchema,
    description: z.string().optional(),
  }),
  edgeCases: z.array(z.string()).max(20).default([]),
});
export type FunctionSpec = z.infer<typeof functionSpecSchema>;

/** The validated behavioural spec of a package's public API. */
export const behaviouralSpecSchema = z.object({
  package: z.string().min(1),
  version: z.string().min(1),
  entryPoint: z.string().min(1).max(300),
  summary: z.string().optional(),
  functions: z.array(functionSpecSchema).min(1).max(50),
});
export type BehaviouralSpec = z.infer<typeof behaviouralSpecSchema>;
