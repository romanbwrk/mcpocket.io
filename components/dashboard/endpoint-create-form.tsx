"use client"

import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import { createEndpointAction } from "@/app/dashboard/actions"
import { Button } from "@/components/ui/button"
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import { endpointErrorFields, endpointHref } from "@/lib/dashboard/ai-endpoints"
import { flattenFolders, type ExplorerFolder } from "@/lib/dashboard/explorer"

import { ActionError } from "./action-error"
import {
  ConnectionPicker,
  useConnectionOptions,
} from "./endpoint-connection-picker"
import { ModelPicker } from "./endpoint-model-picker"
import { useExpandedFolders } from "./expanded-store"
import { useServerAction } from "./use-server-action"

const ROOT = "__root__"

/**
 * "New endpoint" dialog body: folder, name, optional slug, connection and
 * model. Everything else (system prompt, parameters, schemas, pricing) is
 * configured on the endpoint page it opens afterwards.
 */
export function CreateEndpointForm({
  folderId: initialFolderId,
  tree,
  canManageConnections,
  close,
}: {
  folderId: string | null
  tree: ExplorerFolder[]
  canManageConnections: boolean
  close: () => void
}) {
  const { pending, error, run } = useServerAction()
  const { expand } = useExpandedFolders()
  const router = useRouter()
  const { options: connections, error: optionsError } = useConnectionOptions()
  const [connectionId, setConnectionId] = React.useState("")
  const [model, setModel] = React.useState("")
  const folders = flattenFolders(tree)
  const fieldErrors = endpointErrorFields(error)
  // Preselect the only connection.
  const selected =
    connectionId || (connections?.length === 1 ? connections[0].id : "")

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? "").trim()
    const target = text("folder")
    const folderId = target && target !== ROOT ? target : null
    const slug = text("slug")
    const description = text("description")
    run(
      () =>
        createEndpointAction({
          folderId,
          name: text("name"),
          ...(slug && { slug }),
          ...(description && { description }),
          connectionId: selected,
          model: model.trim(),
        }),
      (endpoint) => {
        if (folderId) expand([folderId])
        toast.success(`Endpoint “${endpoint.name}” created`)
        close()
        router.push(endpointHref(endpoint.id))
      }
    )
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>New AI endpoint</DialogTitle>
        <DialogDescription>
          A configured LLM call (system prompt, model, parameters, optional
          input/output schemas) that REST and MCP clients can execute.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        {folders.length > 0 && (
          <Field>
            <FieldLabel htmlFor="endpoint-folder">Folder</FieldLabel>
            <NativeSelect
              id="endpoint-folder"
              name="folder"
              className="w-full"
              defaultValue={initialFolderId ?? ROOT}
            >
              <NativeSelectOption value={ROOT}>
                None (top level)
              </NativeSelectOption>
              {folders.map((o) => (
                <NativeSelectOption key={o.id} value={o.id}>
                  {`${"  ".repeat(o.depth)}${o.name}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field data-invalid={!!fieldErrors.fields.name || undefined}>
          <FieldLabel htmlFor="endpoint-name">Name</FieldLabel>
          <Input
            id="endpoint-name"
            name="name"
            autoFocus
            placeholder="e.g. Summarize ticket"
            maxLength={200}
            aria-invalid={!!fieldErrors.fields.name || undefined}
          />
          {fieldErrors.fields.name && (
            <FieldError>{fieldErrors.fields.name}</FieldError>
          )}
        </Field>
        <Field data-invalid={!!fieldErrors.fields.slug || undefined}>
          <FieldLabel htmlFor="endpoint-slug">Slug</FieldLabel>
          <Input
            id="endpoint-slug"
            name="slug"
            placeholder="Derived from the name"
            maxLength={100}
            spellCheck={false}
            className="font-mono"
            aria-invalid={!!fieldErrors.fields.slug || undefined}
          />
          {fieldErrors.fields.slug ? (
            <FieldError>{fieldErrors.fields.slug}</FieldError>
          ) : (
            <FieldDescription>
              Used in URLs instead of the id, e.g.{" "}
              <code>/api/ai/endpoints/summarize-ticket</code>.
            </FieldDescription>
          )}
        </Field>
        <ConnectionPicker
          id="endpoint-connection"
          value={selected}
          onChange={setConnectionId}
          options={connections}
          error={fieldErrors.fields.connectionId}
          canManageConnections={canManageConnections}
        />
        <ModelPicker
          id="endpoint-model"
          connectionId={selected}
          value={model}
          onChange={setModel}
          error={fieldErrors.fields.model}
        />
        <Field>
          <FieldLabel htmlFor="endpoint-description">Description</FieldLabel>
          <Textarea
            id="endpoint-description"
            name="description"
            placeholder="Optional"
            maxLength={2000}
            rows={2}
          />
        </Field>
      </FieldGroup>
      <ActionError error={optionsError} />
      {fieldErrors.unmatched && <ActionError error={error} />}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={pending || !selected}>
          {pending ? "Saving…" : "Create endpoint"}
        </Button>
      </DialogFooter>
    </form>
  )
}
