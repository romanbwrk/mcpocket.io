import {
  ADMIN_ACCESS,
  roleHasCapability,
  type Access,
} from "@mcpocket/core/domain/access"

/**
 * What the signed-in dashboard user may change, for hiding or disabling
 * controls (the services enforce the same rules on every call anyway).
 */
export type DashboardPermissions = {
  /** Create / configure / move / delete folders, tubes and AI endpoints. */
  manageStructure: boolean
  /** Admin pages: API keys, AI provider connections, webhooks. */
  manageAccess: boolean
  /** Run AI endpoints from the playground (`endpoints:execute`). */
  executeEndpoints: boolean
}

/** Permissions of an actor's access; no access = trusted internal actor (admin). */
export function dashboardPermissions(
  access: Pick<Access, "role"> | undefined
): DashboardPermissions {
  const role = (access ?? ADMIN_ACCESS).role
  return {
    manageStructure: roleHasCapability(role, "structure:manage"),
    manageAccess: roleHasCapability(role, "access:manage"),
    executeEndpoints: roleHasCapability(role, "endpoints:execute"),
  }
}
