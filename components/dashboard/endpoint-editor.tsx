"use client"

import { RotateCcwIcon, SaveIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { updateEndpointAction } from "@/app/dashboard/actions"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import {
  endpointErrorFields,
  endpointFormFields,
  parseEndpointForm,
  PARAM_FIELDS,
  type EndpointField,
  type EndpointFieldErrors,
  type EndpointFormFields,
} from "@/lib/dashboard/ai-endpoints"
import { parseSchemaText } from "@/lib/dashboard/tube-settings"
import { buildSystemPrompt } from "@mcpocket/core/domain/ai-endpoint-format"
import type {
  AiEndpoint,
  AiEndpointFormat,
} from "@mcpocket/core/domain/schemas"
import type { AiConnectionOption } from "@mcpocket/core/services/ai-connections"

import { ActionError } from "./action-error"
import { ConnectionPicker } from "./endpoint-connection-picker"
import { restoreEndpointDraft, setEndpointDraft } from "./endpoint-draft-store"
import { ModelPicker } from "./endpoint-model-picker"
import { JsonEditor } from "./json-editor"
import { useServerAction } from "./use-server-action"

const PARAM_LABELS: Record<
  keyof typeof PARAM_FIELDS,
  { label: string; step: string }
> = {
  temperature: { label: "Temperature", step: "0.1" },
  maxTokens: { label: "Max tokens", step: "1" },
  topP: { label: "Top P", step: "0.05" },
  frequencyPenalty: { label: "Frequency penalty", step: "0.1" },
  presencePenalty: { label: "Presence penalty", step: "0.1" },
  seed: { label: "Seed", step: "1" },
}

/**
 * Configuration editor of an AI endpoint (ai-endpoints/07): every field of
 * the endpoint, saved at once through `updateEndpointAction`. Local checks
 * (JSON syntax, number ranges) run while typing; service errors (invalid
 * JSON Schema, taken slug, unknown connection) are shown under their field.
 * `readOnly` (no `structure:manage`) disables every control.
 */
export function EndpointEditor({
  endpoint,
  connections,
  canManageConnections,
  readOnly,
}: {
  endpoint: AiEndpoint
  connections: AiConnectionOption[]
  canManageConnections: boolean
  readOnly: boolean
}) {
  const saved = React.useMemo(() => endpointFormFields(endpoint), [endpoint])
  // An unsaved draft survives switching to the playground tab and back.
  const [fields, setFields] = React.useState<EndpointFormFields>(
    () => restoreEndpointDraft(endpoint.id, saved) ?? saved
  )
  const [lastSaved, setLastSaved] = React.useState(saved)
  // A newer saved version (live update, another tab) replaces an untouched form.
  if (saved !== lastSaved) {
    setLastSaved(saved)
    if (sameFields(fields, lastSaved)) setFields(saved)
  }
  const { pending, error, run, setError } = useServerAction()
  const parsed = parseEndpointForm(fields)
  const local: EndpointFieldErrors = parsed.ok ? {} : parsed.errors
  const remote = endpointErrorFields(error)
  const dirty = !sameFields(fields, saved)
  // Shared with the playground, which flags unsaved changes.
  React.useEffect(() => {
    setEndpointDraft(endpoint.id, saved, dirty ? fields : null)
  }, [endpoint.id, saved, fields, dirty])

  const errorOf = (key: EndpointField) => local[key] ?? remote.fields[key]
  const set = (key: EndpointField) => (value: string) => {
    setFields((f) => ({ ...f, [key]: value }))
    // Server errors describe the submitted values; editing makes them stale.
    if (error) setError(null)
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!parsed.ok || readOnly) return
    run(
      () => updateEndpointAction(endpoint.id, parsed.value),
      (updated) => {
        toast.success(`Endpoint “${updated.name}” saved`)
        setFields(endpointFormFields(updated))
      }
    )
  }

  function reset() {
    setFields(saved)
    setError(null)
  }

  const text = (key: EndpointField) => ({
    value: fields[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set(key)(e.target.value),
    "aria-invalid": !!errorOf(key) || undefined,
  })

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <fieldset disabled={readOnly} className="contents">
        <Card>
          <CardHeader>
            <CardTitle>General</CardTitle>
            <CardDescription>
              How the endpoint is found: by id or slug over REST (
              <code>/api/ai/endpoints/{fields.slug || "…"}</code>) and MCP.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 md:grid-cols-2">
              <TextField
                id="endpoint-name"
                label="Name"
                error={errorOf("name")}
              >
                <Input id="endpoint-name" maxLength={200} {...text("name")} />
              </TextField>
              <TextField
                id="endpoint-slug"
                label="Slug"
                error={errorOf("slug")}
                description="Lowercase letters, digits and single hyphens; unique."
              >
                <Input
                  id="endpoint-slug"
                  maxLength={100}
                  spellCheck={false}
                  className="font-mono"
                  {...text("slug")}
                />
              </TextField>
              <TextField
                id="endpoint-description"
                label="Description"
                error={errorOf("description")}
                className="md:col-span-2"
              >
                <Textarea
                  id="endpoint-description"
                  placeholder="Optional"
                  maxLength={2000}
                  rows={2}
                  {...text("description")}
                />
              </TextField>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Model</CardTitle>
            <CardDescription>
              Provider connection, model id and generation parameters. Empty
              parameters use the provider&apos;s defaults.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 md:grid-cols-2">
              <ConnectionPicker
                id="endpoint-connection"
                value={fields.connectionId}
                onChange={set("connectionId")}
                options={connections}
                error={errorOf("connectionId")}
                canManageConnections={canManageConnections}
                disabled={readOnly}
              />
              <ModelPicker
                id="endpoint-model"
                connectionId={fields.connectionId}
                value={fields.model}
                onChange={set("model")}
                error={errorOf("model")}
                disabled={readOnly}
              />
              <div className="grid grid-cols-2 gap-3 md:col-span-2 lg:grid-cols-3">
                {(
                  Object.keys(PARAM_LABELS) as (keyof typeof PARAM_LABELS)[]
                ).map((key) => (
                  <TextField
                    key={key}
                    id={`endpoint-${key}`}
                    label={PARAM_LABELS[key].label}
                    error={errorOf(key)}
                  >
                    <Input
                      id={`endpoint-${key}`}
                      type="number"
                      inputMode="decimal"
                      step={PARAM_LABELS[key].step}
                      min={key === "seed" ? undefined : PARAM_FIELDS[key].min}
                      max={key === "seed" ? undefined : PARAM_FIELDS[key].max}
                      placeholder="Default"
                      {...text(key)}
                    />
                  </TextField>
                ))}
              </div>
              <TextField
                id="endpoint-stop"
                label="Stop sequences"
                error={errorOf("stop")}
                description="One per line (up to 16)."
                className="md:col-span-2"
              >
                <Textarea
                  id="endpoint-stop"
                  rows={2}
                  spellCheck={false}
                  className="font-mono"
                  placeholder="Optional"
                  {...text("stop")}
                />
              </TextField>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>System prompt</CardTitle>
            <CardDescription>
              Sent as the system message of every execution; the execution input
              becomes the user message.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <TextField
              id="endpoint-system-prompt"
              label="System prompt"
              labelClassName="sr-only"
              error={errorOf("systemPrompt")}
            >
              <Textarea
                id="endpoint-system-prompt"
                rows={10}
                placeholder="You are …"
                className="min-h-40 font-mono"
                {...text("systemPrompt")}
              />
            </TextField>
            <EffectivePrompt fields={fields} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Input &amp; output</CardTitle>
            <CardDescription>
              Text input is a plain string; JSON input is any JSON value,
              checked against the optional input schema. Text output is returned
              as generated; JSON output is parsed and checked against the
              optional output schema.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 lg:grid-cols-2">
              <FormatSide
                side="input"
                format={fields.inputFormat}
                onFormatChange={set("inputFormat")}
                schema={fields.inputSchema}
                onSchemaChange={set("inputSchema")}
                formatError={errorOf("inputFormat")}
                schemaError={errorOf("inputSchema")}
                readOnly={readOnly}
              />
              <FormatSide
                side="output"
                format={fields.outputFormat}
                onFormatChange={set("outputFormat")}
                schema={fields.outputSchema}
                onSchemaChange={set("outputSchema")}
                formatError={errorOf("outputFormat")}
                schemaError={errorOf("outputSchema")}
                readOnly={readOnly}
              />
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pricing</CardTitle>
            <CardDescription>
              Price per 1M tokens, used to estimate the cost of an execution
              when the provider does not report one. Both or neither.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <TextField
                id="endpoint-price-input"
                label="Input / 1M tokens"
                error={errorOf("inputPerMillion")}
              >
                <Input
                  id="endpoint-price-input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  placeholder="e.g. 0.15"
                  {...text("inputPerMillion")}
                />
              </TextField>
              <TextField
                id="endpoint-price-output"
                label="Output / 1M tokens"
                error={errorOf("outputPerMillion")}
              >
                <Input
                  id="endpoint-price-output"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  placeholder="e.g. 0.60"
                  {...text("outputPerMillion")}
                />
              </TextField>
            </FieldGroup>
          </CardContent>
        </Card>
      </fieldset>

      {remote.unmatched && <ActionError error={error} />}

      {!readOnly && (
        <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-end gap-2 border-t bg-background/95 px-4 py-2.5 backdrop-blur md:-mx-6 md:px-6">
          <span
            className="mr-auto text-xs text-muted-foreground"
            aria-live="polite"
          >
            {dirty
              ? parsed.ok
                ? "Unsaved changes"
                : "Fix the highlighted fields to save"
              : "All changes saved"}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!dirty || pending}
            onClick={reset}
          >
            <RotateCcwIcon data-icon="inline-start" />
            Discard
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={!dirty || !parsed.ok || pending}
          >
            <SaveIcon data-icon="inline-start" />
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      )}
    </form>
  )
}

function sameFields(a: EndpointFormFields, b: EndpointFormFields) {
  return (Object.keys(a) as EndpointField[]).every((k) => a[k] === b[k])
}

function TextField({
  id,
  label,
  labelClassName,
  error,
  description,
  className,
  children,
}: {
  id: string
  label: string
  labelClassName?: string
  error?: string
  description?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <Field data-invalid={!!error || undefined} className={className}>
      <FieldLabel htmlFor={id} className={labelClassName}>
        {label}
      </FieldLabel>
      {children}
      {error ? (
        <FieldError>{error}</FieldError>
      ) : description ? (
        <FieldDescription>{description}</FieldDescription>
      ) : null}
    </Field>
  )
}

const FORMAT_HINTS: Record<
  "input" | "output",
  Record<AiEndpointFormat, string>
> = {
  input: {
    text: "The input is a plain string, sent to the model as-is.",
    json: "Any JSON value; a string is sent as-is, anything else as JSON text.",
  },
  output: {
    text: "The result is the generated text.",
    json: "The model is asked for JSON; the result is the parsed value.",
  },
}

/** Format picker of one side, plus its JSON Schema when the side is JSON. */
function FormatSide({
  side,
  format,
  onFormatChange,
  schema,
  onSchemaChange,
  formatError,
  schemaError,
  readOnly,
}: {
  side: "input" | "output"
  format: AiEndpointFormat
  onFormatChange: (value: string) => void
  schema: string
  onSchemaChange: (value: string) => void
  formatError?: string
  schemaError?: string
  readOnly: boolean
}) {
  const label = side === "input" ? "Input" : "Output"
  const formatId = `endpoint-${side}-format`
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <TextField
        id={formatId}
        label={`${label} format`}
        error={formatError}
        description={FORMAT_HINTS[side][format]}
      >
        <NativeSelect
          id={formatId}
          className="w-full sm:w-48"
          value={format}
          onChange={(e) => onFormatChange(e.target.value)}
          aria-invalid={!!formatError || undefined}
        >
          <NativeSelectOption value="text">Text</NativeSelectOption>
          <NativeSelectOption value="json">JSON</NativeSelectOption>
        </NativeSelect>
      </TextField>
      {format === "json" ? (
        <SchemaField
          id={`endpoint-${side}-schema`}
          label={`${label} schema`}
          value={schema}
          onChange={onSchemaChange}
          error={schemaError}
          readOnly={readOnly}
        />
      ) : (
        schema.trim() !== "" && (
          <p
            className="border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs"
            data-testid={`endpoint-${side}-schema-dropped`}
          >
            Text {side} has no schema: the {side} schema will be removed when
            you save. Switch back to JSON to keep it.
          </p>
        )
      )}
    </div>
  )
}

/**
 * The system message an execution actually sends: the prompt above plus the
 * rules appended automatically (same helper as the execution service).
 */
function EffectivePrompt({ fields }: { fields: EndpointFormFields }) {
  const outputSchema =
    fields.outputFormat === "json" ? parseSchemaText(fields.outputSchema) : null
  const prompt = buildSystemPrompt({
    systemPrompt: fields.systemPrompt,
    inputFormat: fields.inputFormat,
    outputFormat: fields.outputFormat,
    outputSchema:
      outputSchema?.ok && outputSchema.value ? outputSchema.value : undefined,
  })
  return (
    <details
      className="group border bg-muted/30 text-xs text-muted-foreground"
      data-testid="endpoint-effective-prompt"
    >
      <summary className="cursor-pointer px-2.5 py-1.5 select-none">
        Rules are appended automatically: the model answers at once, never asks
        questions back and replies in the {label(fields.outputFormat)} output
        format.{" "}
        <span className="underline underline-offset-2 group-open:hidden">
          Show the full system message
        </span>
      </summary>
      <pre className="max-h-80 overflow-auto border-t px-2.5 py-2 font-mono text-[0.7rem] leading-relaxed break-words whitespace-pre-wrap">
        {prompt}
      </pre>
    </details>
  )
}

const label = (format: AiEndpointFormat) =>
  format === "json" ? "JSON" : "text"

function SchemaField({
  id,
  label,
  value,
  onChange,
  error,
  readOnly,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  readOnly: boolean
}) {
  return (
    <Field data-invalid={!!error || undefined} className="min-w-0">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <JsonEditor
        id={id}
        value={value}
        onChange={onChange}
        invalid={!!error}
        readOnly={readOnly}
        placeholder='{ "type": "object", "properties": {} }'
      />
      {error ? (
        <FieldError className="font-mono text-[0.7rem]">{error}</FieldError>
      ) : (
        <FieldDescription>Optional. Empty = no schema.</FieldDescription>
      )}
    </Field>
  )
}
