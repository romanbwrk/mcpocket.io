"use client"

import {
  CircleAlertIcon,
  ExternalLinkIcon,
  Loader2Icon,
  PlayIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react"
import Link from "next/link"
import * as React from "react"

import { runEndpointAction } from "@/app/dashboard/actions"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { endpointFormFields, endpointHref } from "@/lib/dashboard/ai-endpoints"
import {
  changedEndpointFields,
  describeChangedFields,
  executionHref,
  formatCost,
  formatDuration,
  playgroundErrorView,
  type PlaygroundIssue,
  type PlaygroundRun,
} from "@/lib/dashboard/ai-playground"
import { schemaSkeleton } from "@/lib/dashboard/json-skeleton"
import { formatJson, validateJsonText } from "@/lib/dashboard/json-text"
import { Textarea } from "@/components/ui/textarea"
import { endpointFormats } from "@mcpocket/core/domain/ai-endpoint-format"
import type {
  AiEndpoint,
  AiEndpointFormat,
  AiExecutionUsage,
} from "@mcpocket/core/domain/schemas"
import type { ErrorInfo } from "@mcpocket/core/services/errors"

import {
  getPlaygroundState,
  setPlaygroundState,
  useEndpointDraft,
} from "./endpoint-draft-store"
import { CopyButton } from "./copy-block"
import { ExecutionStatusBadge } from "./execution-status"
import { JsonEditor, JsonView } from "./json-editor"
import { useServerAction } from "./use-server-action"

/**
 * Testing playground of an AI endpoint (ai-endpoints/08): the input — plain
 * text for text-input endpoints, else JSON (pre-filled with a skeleton of
 * the input schema, validated while typing) — runs the *saved* configuration through `runEndpointAction`; the result,
 * usage, cost and duration — or the error — are shown with a link to the
 * recorded execution. Input and last run survive switching tabs.
 */
export function EndpointPlayground({
  endpoint,
  canExecute,
}: {
  endpoint: AiEndpoint
  canExecute: boolean
}) {
  const formats = endpointFormats(endpoint)
  const textInput = formats.input === "text"
  const schema = textInput ? null : (endpoint.inputSchema ?? null)
  const skeleton = React.useMemo(
    () => (textInput ? "" : formatJson(schemaSkeleton(schema))),
    [schema, textInput]
  )
  const [input, setInput] = React.useState(() => {
    // Input typed for the other format (the endpoint changed) is dropped.
    const stored = getPlaygroundState(endpoint.id)
    return stored && stored.inputFormat === formats.input
      ? stored.input
      : skeleton
  })
  const [lastRun, setLastRun] = React.useState<PlaygroundRun | null>(
    () => getPlaygroundState(endpoint.id)?.run ?? null
  )
  React.useEffect(() => {
    setPlaygroundState(endpoint.id, {
      input,
      inputFormat: formats.input,
      run: lastRun,
    })
  }, [endpoint.id, input, formats.input, lastRun])

  const { pending, error, run, setError } = useServerAction()
  const deferred = React.useDeferredValue(input)
  const validation = React.useMemo(
    () => (textInput ? null : validateJsonText(deferred, schema)),
    [deferred, schema, textInput]
  )
  const valid = validation === null || validation.ok

  function execute() {
    if (!canExecute || pending) return
    let value: unknown = input
    if (!textInput) {
      const current = validateJsonText(input, schema)
      if (!current.ok) return
      value = current.value
    }
    setLastRun(null)
    run(
      () => runEndpointAction(endpoint.id, value),
      (result) => setLastRun(result)
    )
  }

  function onInputChange(value: string) {
    setInput(value)
    if (error) setError(null)
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      execute()
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <UnsavedChangesNotice endpoint={endpoint} />
      {!canExecute && (
        <Notice tone="muted">
          Your role cannot run endpoints (needs the{" "}
          <code className="font-mono">endpoints:execute</code> capability).
        </Notice>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Input</CardTitle>
            <CardDescription>
              {textInput
                ? "Text input: sent to the model as-is."
                : schema
                  ? "Validated against the endpoint's input schema before running."
                  : "No input schema: any JSON value. A string is sent as-is, anything else as JSON text."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <div onKeyDown={onKeyDown}>
              {textInput ? (
                <Textarea
                  id="playground-input"
                  value={input}
                  onChange={(e) => onInputChange(e.target.value)}
                  rows={12}
                  placeholder="Text to send…"
                  className="min-h-48 font-mono"
                  aria-label="Input text"
                  data-testid="playground-input"
                />
              ) : (
                <JsonEditor
                  id="playground-input"
                  value={input}
                  onChange={onInputChange}
                  invalid={!valid}
                  aria-label="Input JSON"
                  data-testid="playground-input"
                />
              )}
            </div>
            <div className="text-xs" data-testid="playground-validation">
              {validation === null ? (
                <span className="text-muted-foreground">
                  {input.length.toLocaleString()} characters · Ctrl/⌘ + Enter to
                  run
                </span>
              ) : validation.ok ? (
                <span className="text-emerald-700 dark:text-emerald-400">
                  Valid JSON{schema ? " · matches the input schema" : ""}
                </span>
              ) : (
                <ul className="space-y-0.5 text-destructive">
                  {validation.issues.map((issue, i) => (
                    <li key={i}>
                      {validation.kind === "parse" ? "Invalid JSON" : "Schema"}
                      {issue.line !== undefined &&
                        ` (line ${issue.line}, col ${issue.column})`}
                      {validation.kind === "schema" && (
                        <>
                          {" "}
                          <code className="font-mono">
                            input{issue.path ?? ""}
                          </code>
                        </>
                      )}
                      : {issue.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="mr-auto"
                disabled={input === skeleton}
                onClick={() => setInput(skeleton)}
              >
                <RotateCcwIcon data-icon="inline-start" />
                {textInput ? "Clear" : "Reset to skeleton"}
              </Button>
              {validation !== null && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!validation.ok}
                  onClick={() =>
                    validation.ok && setInput(formatJson(validation.value))
                  }
                >
                  Format
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={!canExecute || !valid || pending}
                onClick={execute}
                title="Run (Ctrl/⌘ + Enter)"
              >
                {pending ? (
                  <Loader2Icon
                    data-icon="inline-start"
                    className="animate-spin"
                  />
                ) : (
                  <PlayIcon data-icon="inline-start" />
                )}
                {pending ? "Running…" : "Run"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card aria-live="polite" data-testid="playground-result">
          <CardHeader>
            <CardTitle>Result</CardTitle>
            <CardDescription>
              {formats.output === "text"
                ? "The generated text."
                : endpoint.outputSchema
                  ? "JSON, validated against the output schema."
                  : "JSON (no output schema)."}{" "}
              Each run is recorded in the execution history.
            </CardDescription>
            {lastRun && !pending && (
              <CardAction>
                <ExecutionStatusBadge status={lastRun.status} />
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {pending ? (
              <Running />
            ) : error ? (
              <ErrorBox error={error} />
            ) : lastRun ? (
              <RunView
                endpointId={endpoint.id}
                run={lastRun}
                outputFormat={formats.output}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                Run the endpoint to see its result, token usage, cost and
                duration here.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

/** Flags editor changes that are not saved yet (the run uses the saved config). */
function UnsavedChangesNotice({ endpoint }: { endpoint: AiEndpoint }) {
  const draft = useEndpointDraft(endpoint.id)
  const saved = React.useMemo(() => endpointFormFields(endpoint), [endpoint])
  if (!draft) return null
  const sameBase = changedEndpointFields(saved, draft.base).length === 0
  const changed = sameBase ? changedEndpointFields(saved, draft.fields) : []
  if (changed.length === 0) return null
  return (
    <Notice tone="warning" testId="playground-unsaved">
      <span>
        The configuration has unsaved changes ({describeChangedFields(changed)}
        ). The playground runs the <strong>saved</strong> configuration.
      </span>
      <Button
        size="xs"
        variant="outline"
        nativeButton={false}
        render={<Link href={endpointHref(endpoint.id)} />}
      >
        Back to configuration
      </Button>
    </Notice>
  )
}

function Notice({
  tone,
  testId,
  children,
}: {
  tone: "warning" | "muted"
  testId?: string
  children: React.ReactNode
}) {
  return (
    <div
      role="status"
      data-testid={testId}
      className={
        tone === "warning"
          ? "flex flex-wrap items-center justify-between gap-2 border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
          : "flex flex-wrap items-center gap-2 border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
      }
    >
      {tone === "warning" && (
        <TriangleAlertIcon className="size-3.5 shrink-0 text-amber-600" />
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
        {children}
      </div>
    </div>
  )
}

function Running() {
  const [started] = React.useState(() => Date.now())
  const [now, setNow] = React.useState(started)
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(timer)
  }, [])
  return (
    <div
      role="status"
      className="flex items-center gap-2 py-6 text-xs text-muted-foreground"
    >
      <Loader2Icon className="size-4 animate-spin" />
      Waiting for the provider… {((now - started) / 1000).toFixed(1)} s
    </div>
  )
}

type RunMetrics = {
  model: string | null
  finishReason: string | null
  usage: AiExecutionUsage | null
  cost: number | null
  costSource: "provider" | "pricing" | null
  durationMs: number | null
}

function RunView({
  endpointId,
  run,
  outputFormat,
}: {
  endpointId: string
  run: PlaygroundRun
  outputFormat: AiEndpointFormat
}) {
  const executionId =
    run.status === "succeeded" ? run.outcome.executionId : run.executionId
  const metrics: RunMetrics | null =
    run.status === "succeeded"
      ? run.outcome
      : run.execution && {
          model: run.execution.responseModel ?? run.execution.model,
          finishReason: run.execution.finishReason,
          usage: run.execution.usage,
          cost: run.execution.cost,
          costSource: run.execution.costSource,
          durationMs: run.execution.durationMs,
        }

  return (
    <>
      {run.status === "failed" && <ErrorBox error={run.error} />}
      {metrics && <Metrics metrics={metrics} />}
      {run.status === "succeeded" && (
        <ResultView result={run.outcome.result} outputFormat={outputFormat} />
      )}
      <div className="flex justify-end">
        <Button
          size="xs"
          variant="outline"
          nativeButton={false}
          render={<Link href={executionHref(endpointId, executionId)} />}
          data-testid="playground-execution-link"
        >
          <ExternalLinkIcon data-icon="inline-start" />
          View execution in history
        </Button>
      </div>
    </>
  )
}

function Metrics({ metrics }: { metrics: RunMetrics }) {
  const { usage } = metrics
  const items: [string, React.ReactNode][] = [
    ["Duration", formatDuration(metrics.durationMs)],
    [
      "Tokens",
      usage ? (
        <>
          {usage.totalTokens ?? "—"}
          <span className="text-muted-foreground">
            {" "}
            ({usage.promptTokens ?? "—"} in · {usage.completionTokens ?? "—"}{" "}
            out)
          </span>
        </>
      ) : (
        "—"
      ),
    ],
    [
      "Cost",
      <>
        {formatCost(metrics.cost)}
        {metrics.costSource && (
          <span className="text-muted-foreground">
            {" "}
            ({metrics.costSource === "provider" ? "provider" : "estimated"})
          </span>
        )}
      </>,
    ],
    [
      "Model",
      <code key="m" className="font-mono">
        {metrics.model ?? "—"}
      </code>,
    ],
    ["Finish reason", metrics.finishReason ?? "—"],
  ]
  return (
    <dl
      className="grid grid-cols-2 gap-x-4 gap-y-2 border bg-muted/20 p-2.5 text-xs sm:grid-cols-3"
      data-testid="playground-metrics"
    >
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="truncate font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Text output as preformatted text; JSON output formatted (both copyable). */
function ResultView({
  result,
  outputFormat,
}: {
  result: unknown
  outputFormat: AiEndpointFormat
}) {
  if (result === null || result === undefined) {
    return (
      <p className="text-xs text-muted-foreground">
        The model returned no text.
      </p>
    )
  }
  const text = outputFormat === "text" && typeof result === "string"
  return (
    <div className="relative">
      {text ? (
        <pre
          className="max-h-96 overflow-auto border bg-muted/40 p-2.5 pr-9 font-sans text-xs leading-5 break-words whitespace-pre-wrap"
          data-testid="playground-output"
        >
          {result}
        </pre>
      ) : (
        <JsonView
          value={result}
          className="max-h-96 pr-9"
          data-testid="playground-output"
        />
      )}
      <CopyButton
        value={text ? (result as string) : formatJson(result)}
        label="Copy result"
        className="absolute top-1.5 right-1.5 bg-background/80"
      />
    </div>
  )
}

function ErrorBox({ error }: { error: ErrorInfo }) {
  const view = playgroundErrorView(error)
  return (
    <div
      role="alert"
      data-testid="playground-error"
      className="flex gap-2 border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"
    >
      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{view.title}</p>
        <p className="break-words">{view.message}</p>
        {view.issues.length > 0 && <IssueList issues={view.issues} />}
      </div>
    </div>
  )
}

function IssueList({ issues }: { issues: PlaygroundIssue[] }) {
  return (
    <ul className="list-disc space-y-0.5 pl-4">
      {issues.map((issue, i) => (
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
  )
}
