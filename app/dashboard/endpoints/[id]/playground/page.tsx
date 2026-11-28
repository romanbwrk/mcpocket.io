import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { EndpointPlayground } from "@/components/dashboard/endpoint-playground"
import {
  EndpointHeader,
  loadEndpoint,
} from "@/components/dashboard/endpoint-header"
import { getUserServices } from "@/lib/auth/server"
import { playgroundHref } from "@/lib/dashboard/ai-playground"
import { dashboardPermissions } from "@/lib/dashboard/permissions"

export async function generateMetadata({
  params,
}: PageProps<"/dashboard/endpoints/[id]/playground">): Promise<Metadata> {
  const { id } = await params
  const services = await getUserServices()
  const endpoint = await services.aiEndpoints.get(id).catch(() => null)
  return {
    title: endpoint ? `${endpoint.name} · Playground` : "Endpoint not found",
  }
}

/**
 * AI endpoint page, playground tab (ai-endpoints/08): run the saved
 * configuration with a JSON input and inspect the result, usage, cost and
 * duration. Every run is an ordinary execution recorded in the history.
 */
export default async function EndpointPlaygroundPage({
  params,
}: PageProps<"/dashboard/endpoints/[id]/playground">) {
  const { id } = await params
  const services = await getUserServices()
  const endpoint = await loadEndpoint(services, id)
  if (endpoint.id !== id) redirect(playgroundHref(endpoint.id))
  const permissions = dashboardPermissions(services.actor.access)

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <EndpointHeader
        services={services}
        endpoint={endpoint}
        active="playground"
      />
      <EndpointPlayground
        endpoint={endpoint}
        canExecute={permissions.executeEndpoints}
      />
    </div>
  )
}
