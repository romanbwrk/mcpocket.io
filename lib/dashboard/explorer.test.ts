import { describe, expect, it } from "vitest"

import {
  describeContents,
  leafAncestorIds,
  type ExplorerFolder,
} from "./explorer"

const folder = (
  id: string,
  partial: Partial<ExplorerFolder> = {}
): ExplorerFolder => ({
  id,
  parentId: null,
  name: id,
  children: [],
  tubes: [],
  endpoints: [],
  ...partial,
})

describe("explorer helpers", () => {
  it("finds the folders leading to an endpoint", () => {
    const tree = [
      folder("a", {
        children: [
          folder("b", {
            parentId: "a",
            endpoints: [
              {
                id: "e1",
                folderId: "b",
                name: "E",
                slug: "e",
                model: "m",
              },
            ],
          }),
        ],
      }),
    ]
    expect(leafAncestorIds(tree, "endpoint", "e1")).toEqual(["a", "b"])
    expect(leafAncestorIds(tree, "tube", "e1")).toBeNull()
  })

  it("describes a non-empty folder, endpoints included", () => {
    expect(describeContents({ subfolders: 2, tubes: 1, endpoints: 3 })).toBe(
      " (2 subfolders, 1 tube, 3 endpoints)"
    )
    expect(describeContents({ subfolders: 0, tubes: 0, endpoints: 1 })).toBe(
      " (1 endpoint)"
    )
    expect(describeContents(null)).toBe("")
  })
})
