import {
  ChevronRightIcon,
  FlaskConicalIcon,
  HistoryIcon,
  Settings2Icon,
} from "lucide-react"
import Link from "next/link"
import { notFound } from "next/navigation"

import { EndpointActions } from "@/components/dashboard/endpoint-actions"
import { EndpointIcon } from "@/components/dashboard/endpoint-icon"
import { folderPath } from "@/components/dashboard/tube-header"
import { Badge } from "@/components/ui/badge"
import { endpointHref } from "@/lib/dashboard/ai-endpoints"
import { toExplorerEndpoints } from "@/lib/dashboard/explorer"
import { cn } from "@/lib/utils"
import { NotFoundError } from "@mcpocket/core/domain/errors"
import type { AiEndpoint } from "@mcpocket/core/domain/schemas"
import type { Services } from "@mcpocket/core/services"

/** The endpoint of an endpoint page (id or slug); unknown / out of scope → 404 page. */
export async function loadEndpoint(
  services: Services,
  ref: string
): Promise<AiEndpoint> {
  try {
    return await services.aiEndpoints.get(ref)
  } catch (error) {
    if (error instanceof NotFoundError) notFound()
    throw error
  }
}

/**
 * Tabs of the endpoint page, each its own route under
 * `/dashboard/endpoints/<id>`: configuration (07), playground (08), history
 * (09).
 */
export type EndpointTab = "configuration" | "playground" | "history"

const TABS: { id: EndpointTab; label: string; icon: typeof Settings2Icon }[] = [
  { id: "configuration", label: "Configuration", icon: Settings2Icon },
  { id: "playground", label: "Playground", icon: FlaskConicalIcon },
  { id: "history", label: "History", icon: HistoryIcon },
]

const tabHref = (endpointId: string, tab: EndpointTab) =>
  tab === "configuration"
    ? endpointHref(endpointId)
    : `${endpointHref(endpointId)}/${tab}`

/**
 * Shared header of the endpoint pages: breadcrumb, name, slug / model
 * badges, Move / Delete (explorer dialogs) and the tabs.
 */
export async function EndpointHeader({
  services,
  endpoint,
  active,
}: {
  services: Services
  endpoint: AiEndpoint
  active: EndpointTab
}) {
  const path = await folderPath(services, endpoint.folderId)
  const [dto] = toExplorerEndpoints([endpoint])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
          >
            {path.map((folder) => (
              <span key={folder.id} className="flex items-center gap-1">
                {folder.name}
                <ChevronRightIcon className="size-3" />
              </span>
            ))}
            <span className="text-foreground">{endpoint.name}</span>
          </nav>
          <div className="flex flex-wrap items-center gap-2">
            <EndpointIcon className="size-5 text-muted-foreground" />
            <h1 className="text-lg font-semibold tracking-tight">
              {endpoint.name}
            </h1>
            <Badge variant="secondary">AI endpoint</Badge>
            <Badge variant="outline" className="font-mono">
              {endpoint.slug}
            </Badge>
            <Badge variant="outline" className="font-mono">
              {endpoint.model}
            </Badge>
          </div>
          {endpoint.description && (
            <p className="text-xs text-muted-foreground">
              {endpoint.description}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <EndpointActions endpoint={dto} />
        </div>
      </div>
      <nav aria-label="Endpoint views" className="flex gap-1 border-b">
        {TABS.map((tab) => (
          <Link
            key={tab.id}
            href={tabHref(endpoint.id, tab.id)}
            aria-current={tab.id === active ? "page" : undefined}
            className={cn(
              "-mb-px flex items-center gap-1.5 border-b-2 px-3 py-1.5 text-xs transition-colors",
              tab.id === active
                ? "border-foreground font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <tab.icon className="size-3.5" />
            {tab.label}
          </Link>
        ))}
      </nav>
    </div>
  )
}
