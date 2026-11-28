import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { EndpointEditor } from "@/components/dashboard/endpoint-editor"
import {
  EndpointHeader,
  loadEndpoint,
} from "@/components/dashboard/endpoint-header"
import { getUserServices } from "@/lib/auth/server"
import { endpointHref } from "@/lib/dashboard/ai-endpoints"
import { dashboardPermissions } from "@/lib/dashboard/permissions"
import type { AiConnectionOption } from "@mcpocket/core/services/ai-connections"

export async function generateMetadata({
  params,
}: PageProps<"/dashboard/endpoints/[id]">): Promise<Metadata> {
  const { id } = await params
  const services = await getUserServices()
  const endpoint = await services.aiEndpoints.get(id).catch(() => null)
  return { title: endpoint ? endpoint.name : "Endpoint not found" }
}

/**
 * AI endpoint page, configuration tab (ai-endpoints/07): header (breadcrumb,
 * Move / Delete, tabs) + the configuration editor. `[id]` may also be the
 * slug; it redirects to the id URL so the explorer can highlight the leaf.
 */
export default async function EndpointPage({
  params,
}: PageProps<"/dashboard/endpoints/[id]">) {
  const { id } = await params
  const services = await getUserServices()
  const endpoint = await loadEndpoint(services, id)
  if (endpoint.id !== id) redirect(endpointHref(endpoint.id))
  const permissions = dashboardPermissions(services.actor.access)
  const connections: AiConnectionOption[] = permissions.manageStructure
    ? await services.aiConnections.options()
    : []

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <EndpointHeader
        services={services}
        endpoint={endpoint}
        active="configuration"
      />
      <EndpointEditor
        endpoint={endpoint}
        connections={connections}
        canManageConnections={permissions.manageAccess}
        readOnly={!permissions.manageStructure}
      />
    </div>
  )
}
