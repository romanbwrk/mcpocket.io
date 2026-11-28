"use client"

import {
  CircleCheckIcon,
  CircleXIcon,
  CableIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import {
  createAiConnectionAction,
  deleteAiConnectionAction,
  testAiConnectionAction,
  updateAiConnectionAction,
} from "@/app/dashboard/ai/connections/actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import {
  AI_BASE_URL_PRESETS,
  aiConnectionFormInput,
  headersToText,
  type AiConnectionFormFields,
} from "@/lib/dashboard/ai-connections"
import type {
  AiConnectionTestResult,
  AiConnectionView,
} from "@mcpocket/core/services/ai-connections"
import type { ErrorInfo } from "@mcpocket/core/services/errors"

import { ActionError } from "./action-error"
import { useServerAction } from "./use-server-action"

type PanelDialog =
  | { kind: "create" }
  | { kind: "edit"; connection: AiConnectionView }
  | { kind: "delete"; connection: AiConnectionView }

type TestState =
  { status: "running" } | { status: "done"; result: AiConnectionTestResult }

/** AI provider connections (ai-endpoints/02). */
export function AiConnectionsPanel({
  connections,
}: {
  connections: AiConnectionView[]
}) {
  const [dialog, setDialog] = React.useState<PanelDialog | null>(null)
  const [tests, setTests] = React.useState<Record<string, TestState>>({})
  const [, startTransition] = React.useTransition()

  const runTest = (connection: AiConnectionView) => {
    setTests((t) => ({ ...t, [connection.id]: { status: "running" } }))
    startTransition(async () => {
      const result = await testAiConnectionAction(connection.id)
      if (!result.ok) {
        setTests((t) => {
          const next = { ...t }
          delete next[connection.id]
          return next
        })
        toast.error(result.error.message)
        return
      }
      setTests((t) => ({
        ...t,
        [connection.id]: { status: "done", result: result.data },
      }))
      if (result.data.ok) {
        toast.success(
          `“${connection.name}” works: ${result.data.models.length} models`
        )
      } else {
        toast.error(`“${connection.name}”: ${result.data.error.message}`)
      }
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Connections</h2>
        <Button size="sm" onClick={() => setDialog({ kind: "create" })}>
          <PlusIcon /> New connection
        </Button>
      </div>

      {connections.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CableIcon />
            </EmptyMedia>
            <EmptyTitle>No AI connections</EmptyTitle>
            <EmptyDescription>
              Add an OpenAI-compatible provider (base URL + API key) for AI
              endpoints to call.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Connection</TableHead>
                <TableHead>API key</TableHead>
                <TableHead>Extra headers</TableHead>
                <TableHead>Test</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {connections.map((c) => (
                <TableRow key={c.id} data-connection-id={c.id}>
                  <TableCell className="max-w-72">
                    <div className="font-medium">{c.name}</div>
                    <div
                      className="truncate font-mono text-xs text-muted-foreground"
                      title={c.baseUrl}
                    >
                      {c.baseUrl}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {c.apiKeyMasked ?? (
                      <span className="text-muted-foreground">none</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-48 truncate text-xs">
                    {Object.keys(c.headers).join(", ") || "—"}
                  </TableCell>
                  <TableCell className="max-w-72">
                    <TestFeedback
                      state={tests[c.id]}
                      onTest={() => runTest(c)}
                    />
                  </TableCell>
                  <TableCell>
                    <ConnectionActions
                      connection={c}
                      open={setDialog}
                      onTest={() => runTest(c)}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent className="sm:max-w-lg">
          {dialog && (
            <DialogBody
              key={`${dialog.kind}:${"connection" in dialog ? dialog.connection.id : ""}`}
              dialog={dialog}
              setDialog={setDialog}
              onCreated={runTest}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function TestFeedback({
  state,
  onTest,
}: {
  state: TestState | undefined
  onTest: () => void
}) {
  if (!state) {
    return (
      <Button variant="outline" size="xs" onClick={onTest}>
        <ZapIcon /> Test
      </Button>
    )
  }
  if (state.status === "running") {
    return <span className="text-xs text-muted-foreground">Testing…</span>
  }
  const { result } = state
  return (
    <button
      type="button"
      onClick={onTest}
      title="Test again"
      className="flex min-w-0 items-start gap-1.5 text-left text-xs"
      data-testid="ai-connection-test-result"
    >
      {result.ok ? (
        <>
          <CircleCheckIcon className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
          <span>
            OK · {result.models.length} models · {result.durationMs} ms
          </span>
        </>
      ) : (
        <>
          <CircleXIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <span className="text-destructive">
            {result.error.status ? `HTTP ${result.error.status}: ` : ""}
            {result.error.message}
          </span>
        </>
      )}
    </button>
  )
}

function ConnectionActions({
  connection,
  open,
  onTest,
}: {
  connection: AiConnectionView
  open: (dialog: PanelDialog) => void
  onTest: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Actions for ${connection.name}`}
          />
        }
      >
        <MoreHorizontalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onClick={() => open({ kind: "edit", connection })}>
          <PencilIcon /> Edit
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onTest}>
          <ZapIcon /> Test connection
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => open({ kind: "delete", connection })}
        >
          <Trash2Icon /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type BodyProps = {
  dialog: PanelDialog
  setDialog: (dialog: PanelDialog | null) => void
  onCreated: (connection: AiConnectionView) => void
}

function DialogBody(props: BodyProps) {
  return props.dialog.kind === "delete" ? (
    <ConfirmDelete {...props} />
  ) : (
    <ConnectionForm {...props} />
  )
}

function initialFields(
  connection: AiConnectionView | null
): AiConnectionFormFields {
  return {
    name: connection?.name ?? "",
    baseUrl: connection?.baseUrl ?? "",
    apiKey: "",
    removeApiKey: false,
    headers: connection ? headersToText(connection.headers) : "",
  }
}

function ConnectionForm({ dialog, setDialog, onCreated }: BodyProps) {
  const editing = dialog.kind === "edit" ? dialog.connection : null
  const [fields, setFields] = React.useState(() => initialFields(editing))
  const [formError, setFormError] = React.useState<ErrorInfo | null>(null)
  const { pending, error, run } = useServerAction()
  const set = (patch: Partial<AiConnectionFormFields>) =>
    setFields((f) => ({ ...f, ...patch }))

  function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    const converted = aiConnectionFormInput(fields, editing !== null)
    if (!converted.ok) {
      setFormError({ code: "validation_error", message: converted.error })
      return
    }
    setFormError(null)
    if (editing) {
      run(
        () => updateAiConnectionAction(editing.id, converted.input),
        (c) => {
          toast.success(`Connection “${c.name}” updated`)
          setDialog(null)
        }
      )
    } else {
      run(
        () => createAiConnectionAction(converted.input),
        (c) => {
          toast.success(`Connection “${c.name}” created`)
          setDialog(null)
          onCreated(c)
        }
      )
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>
          {editing ? `Edit “${editing.name}”` : "New AI connection"}
        </DialogTitle>
        <DialogDescription>
          Any OpenAI-compatible API: MCPocket calls{" "}
          <code>{"{base URL}/chat/completions"}</code> and <code>/models</code>{" "}
          with <code>Authorization: Bearer</code>.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup className="max-h-[60vh] overflow-y-auto pr-1">
        <Field>
          <FieldLabel htmlFor="ai-connection-name">Name</FieldLabel>
          <Input
            id="ai-connection-name"
            required
            value={fields.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="OpenRouter"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="ai-connection-url">Base URL</FieldLabel>
          <Input
            id="ai-connection-url"
            required
            type="url"
            value={fields.baseUrl}
            onChange={(e) => set({ baseUrl: e.target.value })}
            placeholder="https://openrouter.ai/api/v1"
            autoComplete="off"
          />
          <div className="flex flex-wrap gap-1">
            {AI_BASE_URL_PRESETS.map((p) => (
              <Badge
                key={p.url}
                render={<button type="button" />}
                variant={fields.baseUrl === p.url ? "default" : "outline"}
                onClick={() =>
                  set({ baseUrl: p.url, name: fields.name || p.label })
                }
              >
                {p.label}
              </Badge>
            ))}
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor="ai-connection-key">API key</FieldLabel>
          <Input
            id="ai-connection-key"
            type="password"
            value={fields.apiKey}
            disabled={fields.removeApiKey}
            onChange={(e) => set({ apiKey: e.target.value })}
            placeholder={
              editing?.apiKeyMasked
                ? `${editing.apiKeyMasked} (leave empty to keep)`
                : "sk-…"
            }
            autoComplete="new-password"
          />
          <FieldDescription>
            Stored encrypted; only the last 4 characters are shown again. Leave
            empty for providers without auth (local Ollama).
          </FieldDescription>
        </Field>
        {editing?.hasApiKey && (
          <Field orientation="horizontal">
            <Switch
              id="ai-connection-remove-key"
              checked={fields.removeApiKey}
              onCheckedChange={(checked) =>
                set({ removeApiKey: checked, apiKey: "" })
              }
            />
            <FieldLabel htmlFor="ai-connection-remove-key">
              Remove the stored API key
            </FieldLabel>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="ai-connection-headers">Extra headers</FieldLabel>
          <Textarea
            id="ai-connection-headers"
            rows={3}
            className="font-mono text-xs"
            value={fields.headers}
            onChange={(e) => set({ headers: e.target.value })}
            placeholder={"HTTP-Referer: https://example.com\nX-Title: MCPocket"}
          />
          <FieldDescription>
            One <code>Name: value</code> per line, sent with every request (not
            encrypted).
          </FieldDescription>
        </Field>
      </FieldGroup>
      <ActionError error={formError ?? error} />
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : editing ? "Save" : "Create connection"}
        </Button>
      </DialogFooter>
    </form>
  )
}

function ConfirmDelete({ dialog, setDialog }: BodyProps) {
  const { pending, error, run } = useServerAction()
  if (dialog.kind !== "delete") return null
  const { connection } = dialog

  function onConfirm() {
    run<undefined>(
      () => deleteAiConnectionAction(connection.id),
      () => {
        toast.success(`Connection “${connection.name}” deleted`)
        setDialog(null)
      }
    )
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Delete AI connection?</DialogTitle>
        <DialogDescription>
          “{connection.name}” and its stored API key are removed. Connections
          still used by endpoints cannot be deleted.
        </DialogDescription>
      </DialogHeader>
      <ActionError error={error} />
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button
          type="button"
          variant="destructive"
          disabled={pending}
          onClick={onConfirm}
        >
          {pending ? "Working…" : "Delete"}
        </Button>
      </DialogFooter>
    </div>
  )
}
