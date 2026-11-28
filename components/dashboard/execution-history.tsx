import { HistoryIcon, SearchXIcon } from "lucide-react"
import Link from "next/link"
import { Suspense } from "react"

import { ActionError } from "@/components/dashboard/action-error"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { endpointHref } from "@/lib/dashboard/ai-endpoints"
import {
  EMPTY_HISTORY_QUERY,
  formatTokens,
  historyFilterCount,
  historyHref,
  historyListInput,
  historySearch,
  type HistoryQuery,
} from "@/lib/dashboard/ai-history"
import {
  formatCost,
  formatDuration,
  playgroundHref,
} from "@/lib/dashboard/ai-playground"
import { actorToString } from "@mcpocket/core/domain/actor"
import { NotFoundError } from "@mcpocket/core/domain/errors"
import {
  MAX_PAGE_LIMIT,
  type PageResult,
} from "@mcpocket/core/domain/pagination"
import type { AiEndpoint } from "@mcpocket/core/domain/schemas"
import type { AiExecutionSummary } from "@mcpocket/core/services/ai-executions"
import type { Services } from "@mcpocket/core/services"
import { normalizeError } from "@mcpocket/core/services/errors"

import { ExecutionFilters } from "./execution-filters"
import {
  ExecutionInspector,
  type ExecutionInspectorData,
} from "./execution-inspector"
import { ExecutionStatusBadge } from "./execution-status"
import { ItemRow } from "./item-row"
import { ListPagination } from "./list-pagination"
import { UtcTime } from "./utc-time"

/** Recent executions sampled for the caller / model suggestions. */
const SUGGESTION_SAMPLE = 200

/**
 * Searchable execution history (ai-endpoints/09), shared by the global AI
 * history page and an endpoint's history tab (`endpoint` pins the list to
 * it and hides the endpoint filter / column). Filters, page and the
 * execution open in the inspector all live in the URL (`HistoryQuery`).
 */
export async function ExecutionHistory({
  services,
  pathname,
  query,
  endpoint,
}: {
  services: Services
  pathname: string
  query: HistoryQuery
  endpoint?: AiEndpoint
}) {
  const [endpoints, sample] = await Promise.all([
    endpoint
      ? [endpoint]
      : services.aiEndpoints
          .list({ limit: MAX_PAGE_LIMIT })
          .then((page) => page.data),
    services.aiExecutions
      .list({
        limit: SUGGESTION_SAMPLE,
        ...(endpoint && { endpointId: endpoint.id }),
      })
      .then((page) => page.data),
  ])
  const names = new Map(endpoints.map((e) => [e.id, e.name]))
  const actors = distinct([
    actorToString(services.actor),
    ...sample.map((e) => e.actor),
  ])
  const models = distinct([
    ...endpoints.map((e) => e.model),
    ...sample.map((e) => e.model),
  ])
  // Suspense keys ignore `execution`: opening the inspector keeps the list.
  const search = historySearch(query, { withExecution: false })

  return (
    <>
      <ExecutionFilters
        key={`filters?${search}`}
        pathname={pathname}
        query={query}
        endpoints={
          endpoint
            ? undefined
            : endpoints
                .map(({ id, name, slug }) => ({ id, name, slug }))
                .sort((a, b) => a.name.localeCompare(b.name))
        }
        actors={actors}
        models={models}
      />

      <Suspense
        key={`executions?${search}`}
        fallback={<ExecutionTableSkeleton />}
      >
        <ExecutionList
          services={services}
          pathname={pathname}
          query={query}
          endpoint={endpoint}
          names={names}
        />
      </Suspense>

      {query.execution && (
        <Suspense key={`execution:${query.execution}`}>
          <InspectorSection
            services={services}
            executionId={query.execution}
            names={names}
            closeHref={historyHref(pathname, query, { execution: undefined })}
          />
        </Suspense>
      )}
    </>
  )
}

const distinct = (values: string[]) =>
  [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b))

async function InspectorSection({
  services,
  executionId,
  names,
  closeHref,
}: {
  services: Services
  executionId: string
  names: Map<string, string>
  closeHref: string
}) {
  let data: ExecutionInspectorData
  try {
    const execution = await services.aiExecutions.get(executionId)
    const endpointName =
      names.get(execution.endpointId) ??
      (await services.aiEndpoints
        .get(execution.endpointId)
        .then((e) => e.name)
        .catch(() => null))
    data = { found: true, execution, endpointName }
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error
    data = { found: false, id: executionId }
  }
  return <ExecutionInspector data={data} closeHref={closeHref} />
}

async function ExecutionList({
  services,
  pathname,
  query,
  endpoint,
  names,
}: {
  services: Services
  pathname: string
  query: HistoryQuery
  endpoint?: AiEndpoint
  names: Map<string, string>
}) {
  const clearHref = historyHref(pathname, {
    ...EMPTY_HISTORY_QUERY,
    limit: query.limit,
  })
  let page: PageResult<AiExecutionSummary>
  try {
    page = await services.aiExecutions.list(
      historyListInput(query, endpoint?.id)
    )
  } catch (error) {
    const info = normalizeError(error)
    if (info.code === "internal_error") throw error
    return (
      <div className="flex flex-col items-start gap-3">
        <ActionError error={info} />
        <Button
          size="sm"
          variant="outline"
          render={<Link href={clearHref} />}
          nativeButton={false}
        >
          Clear filters
        </Button>
      </div>
    )
  }

  if (page.data.length > 0) {
    return (
      <ExecutionTable
        pathname={pathname}
        query={query}
        page={page}
        names={endpoint ? undefined : names}
      />
    )
  }

  const filtered = historyFilterCount(query) > 0
  const outOfRange = page.page.total > 0
  return (
    <Empty className="border border-dashed" data-testid="executions-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          {filtered || outOfRange ? <SearchXIcon /> : <HistoryIcon />}
        </EmptyMedia>
        <EmptyTitle>
          {outOfRange
            ? "No executions on this page"
            : filtered
              ? "No executions match these filters"
              : "No executions yet"}
        </EmptyTitle>
        <EmptyDescription>
          {outOfRange ? (
            `This view has ${page.page.total} executions, but none on page ${query.page}.`
          ) : filtered ? (
            "Try removing a filter, widening the date range or changing the search."
          ) : endpoint ? (
            <>
              Run this endpoint from the{" "}
              <Link href={playgroundHref(endpoint.id)}>playground</Link>, or
              call <code>POST /api/ai/endpoints/{endpoint.slug}/execute</code>{" "}
              or the <code>execute_endpoint</code> MCP tool.
            </>
          ) : (
            <>
              Every call of an AI endpoint — from the playground, REST (
              <code>POST /api/ai/endpoints/&#123;id&#125;/execute</code>) or MCP
              — is recorded here.
            </>
          )}
        </EmptyDescription>
      </EmptyHeader>
      {(filtered || outOfRange) && (
        <EmptyContent>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={
              <Link
                href={
                  outOfRange
                    ? historyHref(pathname, query, { page: 1 })
                    : clearHref
                }
              />
            }
          >
            {outOfRange ? "Go to first page" : "Clear filters"}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  )
}

const dash = <span className="text-muted-foreground">—</span>

/**
 * Execution table: time (UTC), endpoint (global history only), caller,
 * model, status, tokens, cost, duration. Clicking a row (or its time link)
 * opens the inspector via `?execution=<id>`.
 */
function ExecutionTable({
  pathname,
  query,
  page,
  names,
}: {
  pathname: string
  query: HistoryQuery
  page: PageResult<AiExecutionSummary>
  /** Endpoint names for the endpoint column; omitted = no column. */
  names?: Map<string, string>
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time (UTC)</TableHead>
              {names && <TableHead>Endpoint</TableHead>}
              <TableHead>Caller</TableHead>
              <TableHead>Model</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Tokens</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead className="text-right">Duration</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.data.map((e) => {
              const href = historyHref(pathname, query, { execution: e.id })
              return (
                <ItemRow
                  key={e.id}
                  itemId={e.id}
                  selected={query.execution === e.id}
                  href={href}
                >
                  <TableCell>
                    <Link
                      href={href}
                      scroll={false}
                      className="underline-offset-2 hover:underline"
                      title={`Inspect execution ${e.id}`}
                    >
                      <UtcTime iso={e.createdAt} seconds />
                    </Link>
                  </TableCell>
                  {names && (
                    <TableCell className="max-w-48 truncate">
                      <Link
                        href={endpointHref(e.endpointId)}
                        className="underline-offset-2 hover:underline"
                        title={e.endpointSlug}
                      >
                        {names.get(e.endpointId) ?? e.endpointSlug}
                      </Link>
                    </TableCell>
                  )}
                  <TableCell className="max-w-40 truncate font-mono text-[0.7rem]">
                    {e.actor}
                  </TableCell>
                  <TableCell
                    className="max-w-48 truncate font-mono text-[0.7rem]"
                    title={
                      e.responseModel && e.responseModel !== e.model
                        ? `answered by ${e.responseModel}`
                        : undefined
                    }
                  >
                    {e.model}
                  </TableCell>
                  <TableCell>
                    <span
                      className="flex items-center gap-1.5"
                      title={e.error?.message}
                    >
                      <ExecutionStatusBadge status={e.status} />
                      {e.error && (
                        <span className="text-[0.7rem] text-muted-foreground">
                          {e.error.kind}
                        </span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {e.usage?.totalTokens != null
                      ? formatTokens(e.usage.totalTokens)
                      : dash}
                  </TableCell>
                  <TableCell
                    className="text-right tabular-nums"
                    title={
                      e.costSource === "pricing"
                        ? "estimated from the endpoint's pricing"
                        : undefined
                    }
                  >
                    {e.cost === null ? dash : formatCost(e.cost)}
                    {e.costSource === "pricing" && (
                      <span className="text-muted-foreground">*</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatDuration(e.durationMs)}
                  </TableCell>
                </ItemRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <ListPagination
        page={page.page}
        count={page.data.length}
        current={query.page}
        hrefFor={(patch) => historyHref(pathname, query, patch)}
      />
    </div>
  )
}

export function ExecutionTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div
      className="flex flex-col gap-2"
      role="status"
      aria-label="Loading executions"
    >
      <div className="flex flex-col border bg-card">
        <div className="flex gap-4 border-b px-2 py-2.5">
          {Array.from({ length: 7 }, (_, i) => (
            <Skeleton key={i} className="h-3 flex-1" />
          ))}
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex gap-4 border-b px-2 py-3 last:border-0">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 flex-1" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-3 w-12" />
          </div>
        ))}
      </div>
      <Skeleton className="h-4 w-40" />
    </div>
  )
}

/** Filters bar placeholder of the route-level loading UI. */
export function ExecutionFiltersSkeleton() {
  return <Skeleton className="h-24 w-full" />
}
