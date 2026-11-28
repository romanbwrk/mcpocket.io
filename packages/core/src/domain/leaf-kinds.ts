import type { AiEndpoint, Tube } from "./schemas"

/**
 * Folder leaves (client-safe). A folder holds subfolders plus *leaves*:
 * entities that live in exactly one folder (`folderId`) or at the root
 * (`folderId: null`). Tubes and AI endpoints are leaf kinds; adding a kind
 * means:
 *
 * 1. add it to `LeafEntities` and `LEAF_KIND_META` below (tree key, scope
 *    key, labels) and its `<scopeKey>` array to `AccessScopeSchema`;
 * 2. register its storage operations in `LEAF_KIND_OPS`
 *    (`services/leaves.ts`): list, count per folder, cascade delete.
 *
 * Everything folder-shaped then picks it up: the folder tree / hierarchy
 * (`FolderTreeNode[treeKey]`), recursive folder delete and the "not empty"
 * check, access scope (`ScopeView.canAccessLeaf`, folder subtree inheritance,
 * single grants via `AccessScope[scopeKey]`, ancestors made visible) and API
 * key scope validation.
 */

/** The part of a leaf the folder machinery relies on. */
export type FolderLeaf = { id: string; folderId: string | null }

/** Leaf kind → entity type. */
export type LeafEntities = {
  tube: Tube
  endpoint: AiEndpoint
}

export type LeafKind = keyof LeafEntities

export type LeafKindMeta = {
  /** Property holding these leaves on tree nodes and the hierarchy. */
  readonly treeKey: string
  /** `AccessScope` property granting single leaves of this kind. */
  readonly scopeKey: string
  /** Entity name of its errors (`Tube "…" not found`). */
  readonly entity: string
  /** Singular / plural nouns for messages ("2 tube(s)"). */
  readonly label: string
  readonly plural: string
}

export const LEAF_KIND_META = {
  tube: {
    treeKey: "tubes",
    scopeKey: "tubeIds",
    entity: "Tube",
    label: "tube",
    plural: "tubes",
  },
  endpoint: {
    treeKey: "endpoints",
    scopeKey: "endpointIds",
    entity: "Endpoint",
    label: "endpoint",
    plural: "endpoints",
  },
} as const satisfies Record<LeafKind, LeafKindMeta>

/** Every leaf kind, in display order. */
export const LEAF_KINDS = Object.keys(LEAF_KIND_META) as LeafKind[]

export type LeafTreeKey<K extends LeafKind = LeafKind> =
  (typeof LEAF_KIND_META)[K]["treeKey"]
export type LeafScopeKey<K extends LeafKind = LeafKind> =
  (typeof LEAF_KIND_META)[K]["scopeKey"]

/** One list per leaf kind, keyed by kind (`{ tube: Tube[] }`). */
export type LeafSets<Leaf extends Record<LeafKind, unknown> = LeafEntities> = {
  [K in LeafKind]: Leaf[K][]
}

/** One list per leaf kind, keyed by tree key (`{ tubes: Tube[] }`). */
export type LeafLists<Leaf extends Record<LeafKind, unknown> = LeafEntities> = {
  [K in LeafKind as LeafTreeKey<K>]: Leaf[K][]
}

/** Re-keys per-kind lists by tree key (`{ tube }` → `{ tubes }`). */
export function toLeafLists<Leaf extends Record<LeafKind, unknown>>(
  sets: LeafSets<Leaf>
): LeafLists<Leaf> {
  const out: Record<string, unknown[]> = {}
  for (const kind of LEAF_KINDS) {
    out[LEAF_KIND_META[kind].treeKey] = sets[kind]
  }
  return out as LeafLists<Leaf>
}

/** Empty per-kind lists. */
export function emptyLeafSets<
  Leaf extends Record<LeafKind, unknown> = LeafEntities,
>(): LeafSets<Leaf> {
  return Object.fromEntries(
    LEAF_KINDS.map((kind) => [kind, []])
  ) as unknown as LeafSets<Leaf>
}
