import { describe, expect, it } from "vitest"

import { dashboardPermissions } from "./permissions"

describe("dashboardPermissions", () => {
  it("follows the role's capabilities; no access = admin", () => {
    expect(dashboardPermissions(undefined)).toEqual({
      manageStructure: true,
      manageAccess: true,
      executeEndpoints: true,
    })
    expect(dashboardPermissions({ role: "operator" })).toEqual({
      manageStructure: true,
      manageAccess: false,
      executeEndpoints: true,
    })
    expect(dashboardPermissions({ role: "readonly" })).toEqual({
      manageStructure: false,
      manageAccess: false,
      executeEndpoints: false,
    })
  })
})
