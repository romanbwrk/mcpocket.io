import type { ErrorInfo } from "@mcpocket/core/services/errors"
import {
  LEAF_KIND_META,
  LEAF_KINDS,
  type LeafEntities,
  type LeafKind,
  type LeafLists,
} from "@mcpocket/core/domain/leaf-kinds"
import type { AiEndpoint, Tube } from "@mcpocket/core/domain/schemas"
import type { FolderTreeNode } from "@mcpocket/core/services/folders"

/**
 * Client-safe DTOs and helpers for the dashboard folder explorer. Shared by
 * server components (which build the DTOs) and client components.
 */

/** What every explorer leaf (tube, …) carries. */
export type ExplorerLeaf = {
  id: string
  /** `null` = top-level leaf. */
  folderId: string | null
  name: string
  description?: string
}

export type ExplorerTube = ExplorerLeaf & {
  enabled: boolean
}

export type ExplorerEndpoint = ExplorerLeaf & {
  slug: string
  model: string
}

/** Explorer DTO per leaf kind (see `@mcpocket/core/domain/leaf-kinds`). */
export type ExplorerLeaves = {
  tube: ExplorerTube
  endpoint: ExplorerEndpoint
}

/** A folder with its subfolders and one leaf list per kind (`tubes`, …). */
export type ExplorerFolder = {
  id: string
  parentId: string | null
  name: string
  description?: string
  children: ExplorerFolder[]
} & LeafLists<ExplorerLeaves>

/** Result of every dashboard server action: data or a normalized service error. */
export type ActionResult<T = undefined> =
  { ok: true; data: T } | { ok: false; error: ErrorInfo }

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" })

const leafBase = (leaf: {
  id: string
  folderId: string | null
  name: string
  description?: string
}): ExplorerLeaf => ({
  id: leaf.id,
  folderId: leaf.folderId,
  name: leaf.name,
  ...(leaf.description !== undefined && { description: leaf.description }),
})

/** Service entity → explorer DTO, per leaf kind. */
const TO_EXPLORER_LEAF: {
  [K in LeafKind]: (leaf: LeafEntities[K]) => ExplorerLeaves[K]
} = {
  tube: (t) => ({ ...leafBase(t), enabled: t.enabled }),
  endpoint: (e) => ({ ...leafBase(e), slug: e.slug, model: e.model }),
}

/** Explorer DTOs of one leaf kind, sorted by name. */
export function toExplorerLeaves<K extends LeafKind>(
  kind: K,
  leaves: LeafEntities[K][]
): ExplorerLeaves[K][] {
  const toDto = TO_EXPLORER_LEAF[kind] as (
    leaf: LeafEntities[K]
  ) => ExplorerLeaves[K]
  return leaves.map(toDto).sort(byName)
}

/** Strips the service tree to what the browser needs, sorted by name. */
export function toExplorerTree(nodes: FolderTreeNode[]): ExplorerFolder[] {
  return nodes
    .map((node) => {
      const leaves = Object.fromEntries(
        LEAF_KINDS.map((kind) => {
          const key = LEAF_KIND_META[kind].treeKey
          return [key, toExplorerLeaves(kind, node[key])]
        })
      ) as LeafLists<ExplorerLeaves>
      return {
        id: node.id,
        parentId: node.parentId,
        name: node.name,
        ...(node.description !== undefined && {
          description: node.description,
        }),
        children: toExplorerTree(node.children),
        ...leaves,
      }
    })
    .sort(byName)
}

/** Tube DTOs for the explorer, sorted by name. */
export function toExplorerTubes(tubes: Tube[]): ExplorerTube[] {
  return toExplorerLeaves("tube", tubes)
}

/** Endpoint DTOs for the explorer, sorted by name. */
export function toExplorerEndpoints(
  endpoints: AiEndpoint[]
): ExplorerEndpoint[] {
  return toExplorerLeaves("endpoint", endpoints)
}

/** The leaves of one kind directly in an explorer folder. */
export const folderLeaves = <K extends LeafKind>(
  folder: ExplorerFolder,
  kind: K
): ExplorerLeaf[] => folder[LEAF_KIND_META[kind].treeKey]

export type FolderOption = {
  id: string
  name: string
  depth: number
  /** "Sales / Inbound / Leads" */
  path: string
}

/** Depth-first list of all folders (for move/parent pickers). */
export function flattenFolders(
  tree: ExplorerFolder[],
  depth = 0,
  prefix = ""
): FolderOption[] {
  return tree.flatMap((folder) => {
    const path = prefix ? `${prefix} / ${folder.name}` : folder.name
    return [
      { id: folder.id, name: folder.name, depth, path },
      ...flattenFolders(folder.children, depth + 1, path),
    ]
  })
}

/** Folder ids from the root down to (and including) the folder containing the leaf. */
export function leafAncestorIds(
  tree: ExplorerFolder[],
  kind: LeafKind,
  leafId: string
): string[] | null {
  for (const folder of tree) {
    if (folderLeaves(folder, kind).some((l) => l.id === leafId)) {
      return [folder.id]
    }
    const below = leafAncestorIds(folder.children, kind, leafId)
    if (below) return [folder.id, ...below]
  }
  return null
}

/** Folder ids from the root down to (and including) the folder containing `tubeId`. */
export const tubeAncestorIds = (tree: ExplorerFolder[], tubeId: string) =>
  leafAncestorIds(tree, "tube", tubeId)

/** Folder ids from the root down to the parent of `folderId` (excluding itself). */
export function folderAncestorIds(
  tree: ExplorerFolder[],
  folderId: string
): string[] | null {
  for (const folder of tree) {
    if (folder.id === folderId) return []
    const below = folderAncestorIds(folder.children, folderId)
    if (below) return [folder.id, ...below]
  }
  return null
}

export function findFolder(
  tree: ExplorerFolder[],
  id: string
): ExplorerFolder | null {
  for (const folder of tree) {
    if (folder.id === id) return folder
    const found = findFolder(folder.children, id)
    if (found) return found
  }
  return null
}

/** " (2 subfolders, 1 tube, 3 endpoints)" from a not-empty conflict's details. */
export function describeContents(details: unknown): string {
  if (!details || typeof details !== "object") return ""
  const d = details as Record<string, unknown>
  const parts: string[] = []
  const add = (n: unknown, one: string, many: string) => {
    if (typeof n === "number" && n > 0)
      parts.push(`${n} ${n === 1 ? one : many}`)
  }
  add(d.subfolders, "subfolder", "subfolders")
  add(d.tubes, "tube", "tubes")
  add(d.endpoints, "endpoint", "endpoints")
  add(d.items, "item", "items")
  return parts.length ? ` (${parts.join(", ")})` : ""
}
