import { z } from "zod"

import { RetryPolicyInputSchema } from "./retry-policy"
import {
  IdSchema,
  ItemErrorSchema,
  ItemSchema,
  ItemStatusSchema,
  JsonObjectSchema,
  LeaseSecondsSchema,
  MAX_TUBE_MEMORY_BLOCKS,
  TimestampSchema,
  TubeMemoryTextSchema,
  TubeSchema,
} from "./schemas"

/**
 * Portable snapshot of a whole tube (client-safe: the dashboard parses it
 * before sending). Written by `tubes.export`, read by `tubes.import`.
 *
 * Holds the settings, instructions, memory and every non-deleted item with
 * its status, result, last error, attempts and timestamps. Ids are kept only
 * for reference: an import always creates a new tube and new item ids.
 * Not included: item history, leases / assigned agents, media files (payload
 * URLs keep pointing at the source instance).
 */

export const TUBE_EXPORT_FORMAT = "mcpocket.tube"
export const TUBE_EXPORT_VERSION = 1

export const ExportedMemoryBlockSchema = z.object({
  text: TubeMemoryTextSchema,
  createdAt: TimestampSchema.optional(),
  updatedAt: TimestampSchema.optional(),
})

export const ExportedTubeSchema = z.object({
  /** Source tube id (reference only). */
  id: IdSchema.optional(),
  name: TubeSchema.shape.name,
  description: TubeSchema.shape.description,
  enabled: z.boolean().default(true),
  schemaDefinition: JsonObjectSchema.optional(),
  retryPolicy: RetryPolicyInputSchema.optional(),
  leaseSeconds: LeaseSecondsSchema.optional(),
  instructions: TubeSchema.shape.instructions,
  memory: z
    .array(ExportedMemoryBlockSchema)
    .max(MAX_TUBE_MEMORY_BLOCKS)
    .default([]),
  /**
   * Pipeline hand-off targets at export time. On import only targets that
   * exist (same id) in the destination are linked again.
   */
  nextTubes: z.array(z.object({ id: IdSchema, name: z.string() })).default([]),
})
export type ExportedTube = z.infer<typeof ExportedTubeSchema>

export const ExportedItemSchema = z.object({
  /** Source item id (reference only; recorded in the import history event). */
  id: IdSchema.optional(),
  status: ItemStatusSchema.default("pending"),
  payload: JsonObjectSchema,
  result: z.unknown().optional(),
  lastError: ItemErrorSchema.nullable().optional(),
  metadata: JsonObjectSchema.default({}),
  tags: ItemSchema.shape.tags.default([]),
  priority: ItemSchema.shape.priority.default(0),
  attempts: ItemSchema.shape.attempts.default(0),
  retryAt: TimestampSchema.nullable().optional(),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
  createdAt: TimestampSchema.optional(),
  updatedAt: TimestampSchema.optional(),
  completedAt: TimestampSchema.nullable().optional(),
})
export type ExportedItem = z.infer<typeof ExportedItemSchema>

export const TubeExportSchema = z.object({
  format: z.literal(TUBE_EXPORT_FORMAT),
  version: z.literal(TUBE_EXPORT_VERSION),
  exportedAt: TimestampSchema.optional(),
  tube: ExportedTubeSchema,
  /** Omitted / `null` when exported without items. */
  items: z.array(ExportedItemSchema).nullable().default(null),
})
export type TubeExport = z.infer<typeof TubeExportSchema>
export type TubeExportInput = z.input<typeof TubeExportSchema>

/** Suggested download name: `<tube-name>.tube.json`. */
export function tubeExportFileName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .toLowerCase()
    .slice(0, 80)
  return `${slug || "tube"}.tube.json`
}
