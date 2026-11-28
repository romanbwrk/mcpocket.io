import type { Metadata } from "next"
import { redirect } from "next/navigation"

import {
  EndpointHeader,
  loadEndpoint,
} from "@/components/dashboard/endpoint-header"
import { ExecutionHistory } from "@/components/dashboard/execution-history"
import { getUserServices } from "@/lib/auth/server"
import {
  endpointHistoryHref,
  historySearch,
  parseHistoryQuery,
} from "@/lib/dashboard/ai-history"

export async function generateMetadata({
  params,
}: PageProps<"/dashboard/endpoints/[id]/history">): Promise<Metadata> {
  const { id } = await params
  const services = await getUserServices()
  const endpoint = await services.aiEndpoints.get(id).catch(() => null)
  return {
    title: endpoint ? `${endpoint.name} · History` : "Endpoint not found",
  }
}

/**
 * AI endpoint page, history tab (ai-endpoints/09): the shared execution
 * history pinned to this endpoint. `?execution=<id>` opens the inspector —
 * the playground links every run here (`executionHref`).
 */
export default async function EndpointHistoryPage({
  params,
  searchParams,
}: PageProps<"/dashboard/endpoints/[id]/history">) {
  const [{ id }, rawQuery] = await Promise.all([params, searchParams])
  const services = await getUserServices()
  const endpoint = await loadEndpoint(services, id)
  const query = parseHistoryQuery(rawQuery)
  const pathname = endpointHistoryHref(endpoint.id)
  if (endpoint.id !== id) {
    const search = historySearch(query)
    redirect(search ? `${pathname}?${search}` : pathname)
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <EndpointHeader
        services={services}
        endpoint={endpoint}
        active="history"
      />
      <ExecutionHistory
        services={services}
        pathname={pathname}
        query={query}
        endpoint={endpoint}
      />
    </div>
  )
}
