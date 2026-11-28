"use client"

import { CircleAlertIcon, ExternalLinkIcon } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import * as React from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { endpointHref } from "@/lib/dashboard/ai-endpoints"
import { executionErrorTitle, formatTokens } from "@/lib/dashboard/ai-history"
import {
  formatCost,
  formatDuration,
  playgroundHref,
} from "@/lib/dashboard/ai-playground"
import type { AiExecution } from "@mcpocket/core/domain/schemas"

import { ExecutionStatusBadge } from "./execution-status"
import { JsonView } from "./json-editor"
import { UtcTime } from "./utc-time"

export type ExecutionInspectorData =
  | {
      found: true
      execution: AiExecution
      /** Current name of the endpoint (null if it is gone / out of scope). */
      endpointName: string | null
    }
  | { found: false; id: string }

/**
 * Execution inspector (right sheet), opened by the history's
 * `?execution=<id>` URL param: everything recorded about one execution —
 * input, system-prompt snapshot, generation params, result, raw provider
 * response and error. Read-only.
 */
export function ExecutionInspector({
  data,
  closeHref,
}: {
  data: ExecutionInspectorData
  closeHref: string
}) {
  const router = useRouter()
  const [open, setOpen] = React.useState(true)
  const close = React.useCallback(() => {
    setOpen(false)
    router.push(closeHref, { scroll: false })
  }, [router, closeHref])

  return (
    <Sheet open={open} onOpenChange={(next) => !next && close()}>
      <SheetContent
        side="right"
        className="w-full data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
        data-testid="execution-inspector"
      >
        {data.found ? (
          <InspectorBody
            execution={data.execution}
            endpointName={data.endpointName}
          />
        ) : (
          <SheetHeader>
            <SheetTitle>Execution not found</SheetTitle>
            <SheetDescription>
              No execution with id <code className="font-mono">{data.id}</code>.
              It may have been deleted with its endpoint.
            </SheetDescription>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  )
}

const dash = <span className="text-muted-foreground">—</span>

function InspectorBody({
  execution: e,
  endpointName,
}: {
  execution: AiExecution
  endpointName: string | null
}) {
  return (
    <>
      <SheetHeader className="border-b pr-12">
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>
            Execution <code className="font-mono">{e.id.slice(0, 8)}</code>
          </SheetTitle>
          <ExecutionStatusBadge status={e.status} />
          {e.structured && <Badge variant="outline">Structured output</Badge>}
        </div>
        <SheetDescription className="font-mono break-all">
          {e.id} · {e.endpointSlug}
        </SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
        <Details execution={e} endpointName={endpointName} />
        {e.error && <ErrorBox error={e.error} />}
        <Section title="Input">
          <JsonView value={e.input} data-testid="execution-input" />
        </Section>
        <Section title="System prompt" aside="snapshot at execution time">
          {e.systemPrompt ? (
            <pre
              className="max-h-64 overflow-auto border bg-muted/40 p-2.5 font-sans text-xs leading-5 break-words whitespace-pre-wrap"
              data-testid="execution-system-prompt"
            >
              {e.systemPrompt}
            </pre>
          ) : (
            <p className="text-xs text-muted-foreground">No system prompt.</p>
          )}
        </Section>
        <Section title="Generation parameters">
          {e.params && Object.keys(e.params).length > 0 ? (
            <JsonView value={e.params} data-testid="execution-params" />
          ) : (
            <p className="text-xs text-muted-foreground">
              Provider defaults (none set).
            </p>
          )}
        </Section>
        <Section title="Result">
          <ResultView execution={e} />
        </Section>
        <Section
          title="Raw provider response"
          aside={e.status === "failed" ? "error body, if any" : undefined}
        >
          {e.rawResponse === undefined || e.rawResponse === null ? (
            <p className="text-xs text-muted-foreground">
              No provider response recorded.
            </p>
          ) : typeof e.rawResponse === "string" ? (
            <pre className="max-h-96 overflow-auto border bg-muted/40 p-2.5 font-mono text-[0.7rem] leading-5 break-words whitespace-pre-wrap">
              {e.rawResponse}
            </pre>
          ) : (
            <JsonView
              value={e.rawResponse}
              className="max-h-96"
              data-testid="execution-raw-response"
            />
          )}
        </Section>
      </div>
    </>
  )
}

function Details({
  execution: e,
  endpointName,
}: {
  execution: AiExecution
  endpointName: string | null
}) {
  const usage = e.usage
  return (
    <dl
      className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs sm:grid-cols-[auto_1fr_auto_1fr]"
      data-testid="execution-details"
    >
      <Detail label="Endpoint">
        {endpointName ? (
          <Link
            href={endpointHref(e.endpointId)}
            className="underline-offset-2 hover:underline"
          >
            {endpointName}
          </Link>
        ) : (
          <code className="font-mono">{e.endpointSlug}</code>
        )}
      </Detail>
      <Detail label="Caller">
        <code className="font-mono">{e.actor}</code>
      </Detail>
      <Detail label="Connection">
        {e.connectionName ?? dash}
        {e.adapter && (
          <span className="text-muted-foreground"> ({e.adapter})</span>
        )}
      </Detail>
      <Detail label="Model">
        <code className="font-mono">{e.model}</code>
      </Detail>
      <Detail label="Answered by">
        {e.responseModel ? (
          <code className="font-mono">{e.responseModel}</code>
        ) : (
          dash
        )}
      </Detail>
      <Detail label="Finish reason">{e.finishReason ?? dash}</Detail>
      <Detail label="Tokens">
        {usage ? (
          <span className="tabular-nums">
            {formatTokens(usage.totalTokens)}
            <span className="text-muted-foreground">
              {" "}
              ({formatTokens(usage.promptTokens)} in ·{" "}
              {formatTokens(usage.completionTokens)} out)
            </span>
          </span>
        ) : (
          dash
        )}
      </Detail>
      <Detail label="Cost">
        <span className="tabular-nums">{formatCost(e.cost)}</span>
        {e.costSource && (
          <span className="text-muted-foreground">
            {" "}
            ({e.costSource === "provider" ? "provider" : "estimated"})
          </span>
        )}
      </Detail>
      <Detail label="Duration">
        <span className="tabular-nums">{formatDuration(e.durationMs)}</span>
      </Detail>
      <Detail label="Started">
        <UtcTime iso={e.createdAt} seconds />
      </Detail>
      <Detail label="Completed">
        <UtcTime iso={e.completedAt} seconds />
      </Detail>
      {endpointName && (
        <Detail label="">
          <Button
            size="xs"
            variant="outline"
            nativeButton={false}
            render={<Link href={playgroundHref(e.endpointId)} />}
          >
            <ExternalLinkIcon data-icon="inline-start" />
            Open playground
          </Button>
        </Detail>
      )}
    </dl>
  )
}

function Detail({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate">{children}</dd>
    </>
  )
}

function Section({
  title,
  aside,
  children,
}: {
  title: string
  aside?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {title}
        </h3>
        {aside && (
          <span className="text-[0.7rem] text-muted-foreground">{aside}</span>
        )}
      </div>
      {children}
    </section>
  )
}

function ResultView({ execution: e }: { execution: AiExecution }) {
  if (e.result === undefined || e.result === null) {
    return (
      <p className="text-xs text-muted-foreground">
        {e.status === "failed"
          ? "No result (failed)."
          : "The model returned no text."}
      </p>
    )
  }
  if (typeof e.result === "string") {
    return (
      <pre
        className="max-h-96 overflow-auto border bg-muted/40 p-2.5 font-sans text-xs leading-5 break-words whitespace-pre-wrap"
        data-testid="execution-result"
      >
        {e.result}
      </pre>
    )
  }
  return (
    <JsonView
      value={e.result}
      className="max-h-96"
      data-testid="execution-result"
    />
  )
}

function ErrorBox({ error }: { error: NonNullable<AiExecution["error"]> }) {
  return (
    <div
      role="alert"
      data-testid="execution-error"
      className="flex gap-2 border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"
    >
      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">
          {executionErrorTitle(error)}{" "}
          <code className="font-mono font-normal opacity-80">{error.kind}</code>
        </p>
        <p className="break-words whitespace-pre-wrap">{error.message}</p>
        {error.issues && error.issues.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-4">
            {error.issues.map((issue, i) => (
              <li key={i}>
                {issue.path && (
                  <>
                    <code className="font-mono">{issue.path}</code>:{" "}
                  </>
                )}
                {issue.message}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
