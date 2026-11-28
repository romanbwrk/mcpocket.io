"use client"

import { cn } from "cn"
import { Loader2Icon, RotateCcwIcon, SearchIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  EMPTY_HISTORY_QUERY,
  historyFilterCount,
  historyHref,
  type HistoryQuery,
} from "@/lib/dashboard/ai-history"
import {
  AI_EXECUTION_STATUSES,
  type AiExecutionStatus,
} from "@mcpocket/core/domain/schemas"

const STATUS_LABELS: Record<AiExecutionStatus, string> = {
  succeeded: "Succeeded",
  failed: "Failed",
}

const STATUS_DOT: Record<AiExecutionStatus, string> = {
  succeeded: "bg-emerald-500",
  failed: "bg-destructive",
}

export type HistoryEndpointOption = { id: string; name: string; slug: string }

type Draft = {
  q: string
  endpointId: string
  status: AiExecutionStatus[]
  actor: string
  model: string
  from: string
  to: string
}

const toDraft = (q: HistoryQuery): Draft => ({
  q: q.q ?? "",
  endpointId: q.endpointId.join(","),
  status: q.status,
  actor: q.actor ?? "",
  model: q.model ?? "",
  from: q.from?.slice(0, 10) ?? "",
  to: q.to?.slice(0, 10) ?? "",
})

/**
 * Execution history filters (ai-endpoints/09): text search, status chips,
 * endpoint (global history only), caller, model and a UTC date range.
 * Applying pushes a new URL; the server page re-renders from `searchParams`.
 * The page keys this component by the query string so it re-syncs on
 * back / forward. Caller and model are exact matches, with suggestions.
 */
export function ExecutionFilters({
  pathname,
  query,
  endpoints,
  actors,
  models,
}: {
  pathname: string
  query: HistoryQuery
  /** Endpoint picker options; omitted on an endpoint's own history tab. */
  endpoints?: HistoryEndpointOption[]
  actors: string[]
  models: string[]
}) {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  const [draft, setDraft] = React.useState(() => toDraft(query))
  const count = historyFilterCount(query)
  const id = React.useId()

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }))

  function navigate(href: string) {
    startTransition(() => router.push(href, { scroll: false }))
  }

  function hrefFor(d: Draft): string {
    const from = d.from || undefined
    const to = d.to || undefined
    return historyHref(pathname, query, {
      q: d.q.trim() || undefined,
      endpointId: endpoints
        ? d.endpointId
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
        : query.endpointId,
      status: d.status,
      actor: d.actor.trim() || undefined,
      model: d.model.trim() || undefined,
      // keep a full ISO datetime from a shared URL unless the date changed
      from: from && query.from?.startsWith(from) ? query.from : from,
      to: to && query.to?.startsWith(to) ? query.to : to,
    })
  }

  function toggleStatus(status: AiExecutionStatus) {
    const next = draft.status.includes(status)
      ? draft.status.filter((s) => s !== status)
      : AI_EXECUTION_STATUSES.filter(
          (s) => s === status || draft.status.includes(s)
        )
    set("status", next)
    // Status chips apply immediately (together with any edited fields).
    navigate(hrefFor({ ...draft, status: next }))
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    navigate(hrefFor(draft))
  }

  function reset() {
    navigate(
      historyHref(pathname, { ...EMPTY_HISTORY_QUERY, limit: query.limit })
    )
  }

  // A shared URL may name endpoints the picker does not list (slugs, lists).
  const knownEndpoint =
    !draft.endpointId || endpoints?.some((e) => e.id === draft.endpointId)

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-3 border bg-card p-3"
      aria-label="Execution filters"
      aria-busy={pending}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-48 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search input, result and error"
            placeholder="Search input, result and error…"
            value={draft.q}
            onChange={(e) => set("q", e.target.value)}
            className="pl-8"
            maxLength={500}
          />
        </div>
        {AI_EXECUTION_STATUSES.map((status) => {
          const on = draft.status.includes(status)
          return (
            <Button
              key={status}
              type="button"
              size="xs"
              variant={on ? "secondary" : "ghost"}
              aria-pressed={on}
              className={cn(on && "ring-1 ring-foreground/20")}
              onClick={() => toggleStatus(status)}
            >
              <span
                className={cn("size-1.5 rounded-full", STATUS_DOT[status])}
                aria-hidden
              />
              {STATUS_LABELS[status]}
            </Button>
          )
        })}
        <div className="ml-auto flex items-center gap-1.5">
          {pending && (
            <Loader2Icon
              className="size-3.5 animate-spin text-muted-foreground"
              aria-label="Loading"
            />
          )}
          {count > 0 && (
            <Button type="button" size="xs" variant="ghost" onClick={reset}>
              <RotateCcwIcon />
              Clear
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-3 lg:grid-cols-6">
        {endpoints && (
          <FilterField
            label="Endpoint"
            htmlFor={`${id}-endpoint`}
            className="col-span-2 md:col-span-1"
          >
            <NativeSelect
              id={`${id}-endpoint`}
              className="w-full"
              value={draft.endpointId}
              onChange={(e) => set("endpointId", e.target.value)}
            >
              <NativeSelectOption value="">All endpoints</NativeSelectOption>
              {!knownEndpoint && (
                <NativeSelectOption value={draft.endpointId}>
                  {draft.endpointId}
                </NativeSelectOption>
              )}
              {endpoints.map((e) => (
                <NativeSelectOption key={e.id} value={e.id}>
                  {e.name} ({e.slug})
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FilterField>
        )}
        <FilterField label="Caller" htmlFor={`${id}-actor`}>
          <Input
            id={`${id}-actor`}
            list={`${id}-actors`}
            value={draft.actor}
            onChange={(e) => set("actor", e.target.value)}
            placeholder="user:admin"
            className="font-mono"
          />
          <datalist id={`${id}-actors`}>
            {actors.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </FilterField>
        <FilterField label="Model" htmlFor={`${id}-model`}>
          <Input
            id={`${id}-model`}
            list={`${id}-models`}
            value={draft.model}
            onChange={(e) => set("model", e.target.value)}
            placeholder="provider/model"
            className="font-mono"
          />
          <datalist id={`${id}-models`}>
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </FilterField>
        <FilterField label="From (UTC)" htmlFor={`${id}-from`}>
          <Input
            id={`${id}-from`}
            type="date"
            value={draft.from}
            onChange={(e) => set("from", e.target.value)}
          />
        </FilterField>
        <FilterField label="To (UTC)" htmlFor={`${id}-to`}>
          <Input
            id={`${id}-to`}
            type="date"
            value={draft.to}
            onChange={(e) => set("to", e.target.value)}
          />
        </FilterField>
        <div
          className={cn(
            "flex justify-end",
            endpoints ? "col-span-2 md:col-span-1" : "lg:col-span-2"
          )}
        >
          <Button type="submit" size="sm" disabled={pending}>
            Apply filters
          </Button>
        </div>
      </div>
    </form>
  )
}

function FilterField({
  label,
  htmlFor,
  className,
  children,
}: {
  label: string
  htmlFor: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-[0.7rem] text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  )
}
