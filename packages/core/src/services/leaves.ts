import type { Actor } from "../domain/actor"
import {
  LEAF_KIND_META,
  LEAF_KINDS,
  type FolderLeaf,
  type LeafEntities,
  type LeafKind,
  type LeafSets,
} from "../domain/leaf-kinds"
import type { Repositories } from "../storage"

import { deleteEndpointCascade } from "./ai-endpoint-records"
import type { ServiceContext } from "./context"
import { emit, tubeEvent } from "./events"

/**
 * Storage operations of one folder leaf kind (see `domain/leaf-kinds.ts`).
 * The folder service, access control and API key validation go through
 * these, never through a kind's repository directly, so a new leaf kind
 * plugs in by adding an entry to `LEAF_KIND_OPS`.
 */
export type LeafKindOps<T extends FolderLeaf> = {
  get(repos: Repositories, id: string): Promise<T | null>
  /** All leaves of this kind (`folderId` omitted), or those of one folder / the root (`null`). */
  list(repos: Repositories, folderId?: string | null): Promise<T[]>
  /** Number of leaves of this kind directly in the folder. */
  count(repos: Repositories, folderId: string): Promise<number>
  /**
   * Deletes one leaf with everything that belongs to it (cascade of a
   * recursive folder delete) and emits its deletion event. Runs inside the
   * caller's transaction; no permission checks (the folder's apply).
   */
  cascadeDelete(
    ctx: ServiceContext,
    actor: Actor,
    repos: Repositories,
    leaf: T,
    at: string
  ): Promise<void>
}

export const LEAF_KIND_OPS: {
  [K in LeafKind]: LeafKindOps<LeafEntities[K]>
} = {
  tube: {
    get: (repos, id) => repos.tubes.get(id),
    list: (repos, folderId) =>
      repos.tubes.list(folderId === undefined ? {} : { folderId }),
    count: (repos, folderId) => repos.tubes.count({ folderId }),
    async cascadeDelete(ctx, actor, repos, tube, at) {
      const items = await repos.items.list({
        tubeId: tube.id,
        includeDeleted: true,
      })
      for (const item of items) await repos.items.delete(item.id)
      await repos.tubes.delete(tube.id)
      emit(ctx, tubeEvent(actor, "tube.deleted", tube, at))
    },
  },
  endpoint: {
    get: (repos, id) => repos.aiEndpoints.get(id),
    list: (repos, folderId) =>
      repos.aiEndpoints.list(folderId === undefined ? {} : { folderId }),
    count: (repos, folderId) => repos.aiEndpoints.count({ folderId }),
    cascadeDelete: deleteEndpointCascade,
  },
}

/** Per-kind operations, typed loosely for loops over `LEAF_KINDS`. */
export const leafOps = (kind: LeafKind): LeafKindOps<FolderLeaf> =>
  LEAF_KIND_OPS[kind] as unknown as LeafKindOps<FolderLeaf>

/** Every leaf of every kind (`{ tube: Tube[], … }`). */
export async function listAllLeaves(repos: Repositories): Promise<LeafSets> {
  const lists = await Promise.all(
    LEAF_KINDS.map((kind) => leafOps(kind).list(repos))
  )
  return Object.fromEntries(
    LEAF_KINDS.map((kind, i) => [kind, lists[i]])
  ) as unknown as LeafSets
}

/** Leaves of every kind directly in `folderId`, per kind. */
export async function countFolderLeaves(
  repos: Repositories,
  folderId: string
): Promise<Record<LeafKind, number>> {
  const counts = await Promise.all(
    LEAF_KINDS.map((kind) => leafOps(kind).count(repos, folderId))
  )
  return Object.fromEntries(
    LEAF_KINDS.map((kind, i) => [kind, counts[i]])
  ) as Record<LeafKind, number>
}

/** Cascade-deletes every leaf (of every kind) directly in `folderId`. */
export async function deleteFolderLeaves(
  ctx: ServiceContext,
  actor: Actor,
  repos: Repositories,
  folderId: string,
  at: string
): Promise<void> {
  for (const kind of LEAF_KINDS) {
    const ops = leafOps(kind)
    for (const leaf of await ops.list(repos, folderId)) {
      await ops.cascadeDelete(ctx, actor, repos, leaf, at)
    }
  }
}

/** "2 tube(s)" fragments, one per kind present (count > 0), in kind order. */
export const describeLeafCounts = (counts: Record<LeafKind, number>) =>
  LEAF_KINDS.filter((kind) => counts[kind] > 0).map(
    (kind) => `${counts[kind]} ${LEAF_KIND_META[kind].label}(s)`
  )
