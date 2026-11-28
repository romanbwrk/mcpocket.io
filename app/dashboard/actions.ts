"use server"

import { revalidatePath } from "next/cache"

import { getUserServices } from "@/lib/auth/server"
import {
  errorExecutionId,
  type PlaygroundRun,
} from "@/lib/dashboard/ai-playground"
import type { ActionResult } from "@/lib/dashboard/explorer"
import type {
  AiEndpoint,
  Folder,
  Item,
  Tube,
  TubeMemoryBlock,
} from "@mcpocket/core/domain/schemas"
import type { Services } from "@mcpocket/core/services"
import type {
  BulkResult,
  RequeueAllResult,
} from "@mcpocket/core/services/items"
import { normalizeError } from "@mcpocket/core/services/errors"
import type { TubeExport } from "@mcpocket/core/domain/tube-export"
import type {
  AiConnectionModels,
  AiConnectionOption,
} from "@mcpocket/core/services/ai-connections"
import { summarizeExecution } from "@mcpocket/core/services/ai-executions"
import type {
  CloneTubeResult,
  ImportTubeResult,
} from "@mcpocket/core/services/tubes"

/**
 * Dashboard server actions. Each one verifies the admin session (redirects
 * to /login otherwise), calls the same application services as REST/MCP with
 * a `user:<name>` actor, revalidates the dashboard layout (folder tree) and
 * returns an `ActionResult` so dialogs can show service errors (validation,
 * cycle, non-empty delete, ...) verbatim. Inputs are `unknown`: the services
 * validate them.
 */
async function run<T>(
  fn: (services: Services) => Promise<T>
): Promise<ActionResult<T>> {
  const services = await getUserServices()
  try {
    const data = await fn(services)
    revalidatePath("/dashboard", "layout")
    return { ok: true, data }
  } catch (error) {
    return { ok: false, error: normalizeError(error) }
  }
}

/** `{ name, description?, parentId: id | null }` */
export async function createFolderAction(
  input: unknown
): Promise<ActionResult<Folder>> {
  return run((s) => s.folders.create(input))
}

/** Rename / describe: `{ name?, description? (null clears) }`. */
export async function updateFolderAction(
  id: string,
  input: unknown
): Promise<ActionResult<Folder>> {
  return run((s) => s.folders.update(id, input))
}

/** `parentId: null` moves to the root. Cycles → `conflict`. */
export async function moveFolderAction(
  id: string,
  parentId: string | null
): Promise<ActionResult<Folder>> {
  return run((s) => s.folders.update(id, { parentId }))
}

/** Non-empty folder → `conflict`, unless `recursive` (deletes the whole subtree). */
export async function deleteFolderAction(
  id: string,
  options?: { recursive?: boolean }
): Promise<ActionResult<{ id: string }>> {
  return run(async (s) => {
    await s.folders.delete(id, { recursive: options?.recursive === true })
    return { id }
  })
}

/** `{ folderId, name, description?, enabled?, schemaDefinition? }` */
export async function createTubeAction(
  input: unknown
): Promise<ActionResult<Tube>> {
  return run((s) => s.tubes.create(input))
}

/** Any tube setting (name, description, enabled, schemaDefinition, folderId). */
export async function updateTubeAction(
  id: string,
  input: unknown
): Promise<ActionResult<Tube>> {
  return run((s) => s.tubes.update(id, input))
}

/** Replaces the tube's instructions; `""` clears them. */
export async function updateTubeInstructionsAction(
  id: string,
  instructions: string
): Promise<ActionResult<Tube>> {
  return run((s) => s.tubes.update(id, { instructions }))
}

/** Appends a memory block `{ text }`. */
export async function addTubeMemoryAction(
  id: string,
  text: string
): Promise<ActionResult<TubeMemoryBlock>> {
  return run((s) => s.tubes.addMemory(id, { text }))
}

/** Replaces the text of one memory block. */
export async function updateTubeMemoryAction(
  id: string,
  memoryId: string,
  text: string
): Promise<ActionResult<TubeMemoryBlock>> {
  return run((s) => s.tubes.updateMemory(id, memoryId, { text }))
}

/** Removes one memory block. */
export async function deleteTubeMemoryAction(
  id: string,
  memoryId: string
): Promise<ActionResult<TubeMemoryBlock>> {
  return run((s) => s.tubes.deleteMemory(id, memoryId))
}

/** `folderId: null` moves the tube to the top level. */
export async function moveTubeAction(
  id: string,
  folderId: string | null
): Promise<ActionResult<Tube>> {
  return run((s) => s.tubes.move(id, folderId))
}

/** Tube with items → `conflict`, unless `force` (deletes its items too). */
export async function deleteTubeAction(
  id: string,
  options?: { force?: boolean }
): Promise<ActionResult<{ id: string }>> {
  return run(async (s) => {
    await s.tubes.delete(id, { force: options?.force === true })
    return { id }
  })
}

// ── AI endpoints (ai-endpoints/07) ───────────────────────────────────────

/**
 * `{ folderId, name, slug?, description?, systemPrompt?, connectionId, model,
 * params?, inputSchema?, outputSchema?, pricing? }` — see `aiEndpoints.create`.
 */
export async function createEndpointAction(
  input: unknown
): Promise<ActionResult<AiEndpoint>> {
  return run((s) => s.aiEndpoints.create(input))
}

/** Any configuration field (`null` clears optional ones); invalid JSON Schemas → `validation_error`. */
export async function updateEndpointAction(
  id: string,
  input: unknown
): Promise<ActionResult<AiEndpoint>> {
  return run((s) => s.aiEndpoints.update(id, input))
}

/** `folderId: null` moves the endpoint to the top level. */
export async function moveEndpointAction(
  id: string,
  folderId: string | null
): Promise<ActionResult<AiEndpoint>> {
  return run((s) => s.aiEndpoints.move(id, folderId))
}

export async function deleteEndpointAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  return run(async (s) => {
    await s.aiEndpoints.delete(id)
    return { id }
  })
}

/** `{ id, name, adapter }` of every provider connection (connection picker). */
export async function listAiConnectionOptionsAction(): Promise<
  ActionResult<AiConnectionOption[]>
> {
  const services = await getUserServices()
  try {
    return { ok: true, data: await services.aiConnections.options() }
  } catch (error) {
    return { ok: false, error: normalizeError(error) }
  }
}

/** Models a connection's provider lists (model dropdown in the editor). */
export async function listAiConnectionModelsAction(
  connectionId: string
): Promise<ActionResult<AiConnectionModels>> {
  const services = await getUserServices()
  try {
    return {
      ok: true,
      data: await services.aiConnections.models(connectionId),
    }
  } catch (error) {
    return { ok: false, error: normalizeError(error) }
  }
}

/**
 * Testing playground (ai-endpoints/08): runs the endpoint's saved
 * configuration with `input` as an ordinary execution (actor
 * `user:<name>`, recorded in the history). A recorded failure (invalid
 * input, provider error / timeout, invalid output, connection problem) is a
 * `failed` run carrying the error and the recorded execution; errors before
 * anything was recorded (unknown endpoint, no `endpoints:execute`) are
 * action errors.
 */
export async function runEndpointAction(
  id: string,
  input: unknown
): Promise<ActionResult<PlaygroundRun>> {
  const services = await getUserServices()
  try {
    const outcome = await services.aiExecutions.execute(id, { input })
    return { ok: true, data: { status: "succeeded", outcome } }
  } catch (thrown) {
    const error = normalizeError(thrown)
    const executionId = errorExecutionId(error)
    if (!executionId) return { ok: false, error }
    const execution = await services.aiExecutions
      .get(executionId)
      .then(summarizeExecution)
      .catch(() => null)
    return {
      ok: true,
      data: { status: "failed", executionId, error, execution },
    }
  }
}

// ── Items (inspector, ticket 12) ─────────────────────────────────────────

/**
 * Same rules as `PATCH /api/items/{id}` / MCP `update_item`: `{ payload?,
 * metadata?, tags?, priority?, status? }`. Invalid transitions → `conflict`,
 * schema violations → `validation_error` (details per payload path).
 */
export async function updateItemAction(
  id: string,
  input: unknown
): Promise<ActionResult<Item>> {
  return run((s) => s.items.update(id, input))
}

/** `agentId: null` unassigns (rejected while processing). */
export async function reassignItemAction(
  id: string,
  agentId: string | null
): Promise<ActionResult<Item>> {
  return run((s) => s.items.reassign(id, { agentId }))
}

/** Soft delete (history kept). */
export async function deleteItemAction(
  id: string
): Promise<ActionResult<Item>> {
  return run((s) => s.items.delete(id))
}

/**
 * Same rules as `POST /api/tubes/{id}/items/bulk`: `{ items: PushItemInput[] }`
 * (≤ 500 entries), one transaction, per-entry results. The import dialog
 * splits larger imports into several calls.
 */
export async function bulkPushItemsAction(
  tubeId: string,
  input: unknown
): Promise<ActionResult<BulkResult>> {
  return run((s) => s.items.bulkPush(tubeId, input))
}

/**
 * Resets a tube: matching items back to a fresh `pending` (see
 * `items.requeueAll`); `input` takes item filters, e.g. `{ status: ["failed"] }`.
 */
export async function resetTubeAction(
  tubeId: string,
  input: unknown = {}
): Promise<ActionResult<RequeueAllResult>> {
  return run((s) => s.items.requeueAll(tubeId, input))
}

/** `{ name?, folderId?, includeItems? }` — see `tubes.clone`. */
export async function cloneTubeAction(
  id: string,
  input: unknown
): Promise<ActionResult<CloneTubeResult>> {
  return run((s) => s.tubes.clone(id, input))
}

/** Tube export document (settings, context, items) — see `tubes.export`. */
export async function exportTubeAction(
  id: string,
  input: unknown = {}
): Promise<ActionResult<TubeExport>> {
  const services = await getUserServices()
  try {
    return { ok: true, data: await services.tubes.export(id, input) }
  } catch (error) {
    return { ok: false, error: normalizeError(error) }
  }
}

/** `{ data, name?, folderId?, includeItems? }` — see `tubes.import`. */
export async function importTubeAction(
  input: unknown
): Promise<ActionResult<ImportTubeResult>> {
  return run((s) => s.tubes.import(input))
}
