"use client"

import { FileUpIcon } from "lucide-react"
import { usePathname, useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import {
  cloneTubeAction,
  createFolderAction,
  createTubeAction,
  deleteEndpointAction,
  deleteFolderAction,
  deleteTubeAction,
  importTubeAction,
  moveEndpointAction,
  moveFolderAction,
  moveTubeAction,
  updateFolderAction,
} from "@/app/dashboard/actions"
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
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { endpointHref } from "@/lib/dashboard/ai-endpoints"
import {
  describeContents,
  flattenFolders,
  type ExplorerEndpoint,
  type ExplorerFolder,
  type ExplorerTube,
} from "@/lib/dashboard/explorer"
import type { DashboardPermissions } from "@/lib/dashboard/permissions"
import type { ShareTarget } from "@/lib/dashboard/share"
import {
  TubeExportSchema,
  type TubeExport,
} from "@mcpocket/core/domain/tube-export"

import { ActionError } from "./action-error"
import { CreateEndpointForm } from "./endpoint-create-form"
import { useExpandedFolders } from "./expanded-store"
import { ShareLinkDialogBody } from "./share-link-dialog"
import { useServerAction } from "./use-server-action"

export type ExplorerDialog =
  | { kind: "createFolder"; parentId: string | null }
  | { kind: "renameFolder"; folder: ExplorerFolder }
  | { kind: "moveFolder"; folder: ExplorerFolder }
  | { kind: "deleteFolder"; folder: ExplorerFolder }
  /** `folderId` preselects the folder; `null` = top level (no folder). */
  | { kind: "createTube"; folderId: string | null }
  | { kind: "moveTube"; tube: ExplorerTube }
  | { kind: "cloneTube"; tube: ExplorerTube }
  | { kind: "deleteTube"; tube: ExplorerTube }
  /** Public share link (+ QR code) of a tube or folder. */
  | { kind: "share"; target: ShareTarget }
  /** AI endpoint (ai-endpoints/07); `folderId` as for `createTube`. */
  | { kind: "createEndpoint"; folderId: string | null }
  | { kind: "moveEndpoint"; endpoint: ExplorerEndpoint }
  | { kind: "deleteEndpoint"; endpoint: ExplorerEndpoint }

type ExplorerContextValue = {
  tree: ExplorerFolder[]
  /** Top-level tubes (no folder). */
  rootTubes: ExplorerTube[]
  /** Top-level AI endpoints (no folder). */
  rootEndpoints: ExplorerEndpoint[]
  /** What the signed-in user may change (controls are hidden otherwise). */
  permissions: DashboardPermissions
  openDialog: (dialog: ExplorerDialog) => void
}

const ExplorerContext = React.createContext<ExplorerContextValue | null>(null)

export function useExplorer() {
  const ctx = React.useContext(ExplorerContext)
  if (!ctx) throw new Error("useExplorer must be used within ExplorerProvider")
  return ctx
}

/** Holds the folder tree and the currently open explorer dialog. */
export function ExplorerProvider({
  tree,
  rootTubes,
  rootEndpoints,
  permissions,
  children,
}: {
  tree: ExplorerFolder[]
  rootTubes: ExplorerTube[]
  rootEndpoints: ExplorerEndpoint[]
  permissions: DashboardPermissions
  children: React.ReactNode
}) {
  const [dialog, setDialog] = React.useState<ExplorerDialog | null>(null)
  const value = React.useMemo(
    () => ({
      tree,
      rootTubes,
      rootEndpoints,
      permissions,
      openDialog: setDialog,
    }),
    [tree, rootTubes, rootEndpoints, permissions]
  )
  return (
    <ExplorerContext.Provider value={value}>
      {children}
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          {dialog && (
            <DialogBody
              // remount per dialog so form state resets
              key={dialogKey(dialog)}
              dialog={dialog}
              tree={tree}
              permissions={permissions}
              close={() => setDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </ExplorerContext.Provider>
  )
}

function dialogKey(d: ExplorerDialog): string {
  switch (d.kind) {
    case "createFolder":
      return `${d.kind}:${d.parentId}`
    case "createTube":
    case "createEndpoint":
      return `${d.kind}:${d.folderId}`
    case "moveEndpoint":
    case "deleteEndpoint":
      return `${d.kind}:${d.endpoint.id}`
    case "renameFolder":
    case "moveFolder":
    case "deleteFolder":
      return `${d.kind}:${d.folder.id}`
    case "share":
      return `${d.kind}:${d.target.kind}:${d.target.id}`
    default:
      return `${d.kind}:${d.tube.id}`
  }
}

type BodyProps = {
  dialog: ExplorerDialog
  tree: ExplorerFolder[]
  permissions: DashboardPermissions
  close: () => void
}

function DialogBody(props: BodyProps) {
  switch (props.dialog.kind) {
    case "createFolder":
    case "renameFolder":
      return <FolderForm {...props} />
    case "moveFolder":
    case "moveTube":
    case "moveEndpoint":
      return <MoveForm {...props} />
    case "deleteFolder":
    case "deleteTube":
    case "deleteEndpoint":
      return <DeleteConfirm {...props} />
    case "createEndpoint":
      return (
        <CreateEndpointForm
          folderId={props.dialog.folderId}
          tree={props.tree}
          canManageConnections={props.permissions.manageAccess}
          close={props.close}
        />
      )
    case "createTube":
      return <CreateTubeForm {...props} />
    case "cloneTube":
      return <CloneTubeForm {...props} />
    case "share":
      return <ShareLinkDialogBody target={props.dialog.target} />
  }
}

const field = (form: FormData, name: string) => String(form.get(name) ?? "")

function Footer({ pending, label }: { pending: boolean; label: string }) {
  return (
    <DialogFooter>
      <DialogClose render={<Button type="button" variant="outline" />}>
        Cancel
      </DialogClose>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : label}
      </Button>
    </DialogFooter>
  )
}

function folderPath(tree: ExplorerFolder[], id: string | null): string {
  if (!id) return "the top level"
  return flattenFolders(tree).find((f) => f.id === id)?.path ?? "unknown folder"
}

function FolderForm({ dialog, tree, close }: BodyProps) {
  const { pending, error, run } = useServerAction()
  const { expand } = useExpandedFolders()
  const editing = dialog.kind === "renameFolder" ? dialog.folder : null
  const parentId = dialog.kind === "createFolder" ? dialog.parentId : null

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = field(form, "name")
    const description = field(form, "description").trim()
    if (editing) {
      run(
        () =>
          updateFolderAction(editing.id, {
            name,
            description:
              description || (editing.description ? null : undefined),
          }),
        (folder) => {
          toast.success(`Folder renamed to “${folder.name}”`)
          close()
        }
      )
    } else {
      run(
        () =>
          createFolderAction({
            name,
            parentId,
            ...(description && { description }),
          }),
        (folder) => {
          expand(parentId ? [parentId, folder.id] : [folder.id])
          toast.success(`Folder “${folder.name}” created`)
          close()
        }
      )
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>
          {editing
            ? "Rename folder"
            : parentId
              ? "New subfolder"
              : "New folder"}
        </DialogTitle>
        <DialogDescription>
          {editing
            ? `Folder “${editing.name}”`
            : `Inside ${folderPath(tree, parentId)}`}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="folder-name">Name</FieldLabel>
          <Input
            id="folder-name"
            name="name"
            autoFocus
            defaultValue={editing?.name}
            placeholder="e.g. Inbound"
            maxLength={200}
            aria-invalid={error?.code === "validation_error" || undefined}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="folder-description">Description</FieldLabel>
          <Textarea
            id="folder-description"
            name="description"
            defaultValue={editing?.description}
            placeholder="Optional"
            maxLength={2000}
            rows={3}
          />
        </Field>
      </FieldGroup>
      <ActionError error={error} />
      <Footer pending={pending} label={editing ? "Save" : "Create folder"} />
    </form>
  )
}

type TubeSource = "blank" | "import"

/** "New tube" dialog: an empty tube, or one restored from an export file. */
function CreateTubeForm(props: BodyProps) {
  const [source, setSource] = React.useState<TubeSource>("blank")
  const toggle = <TubeSourceToggle value={source} onChange={setSource} />
  return source === "blank" ? (
    <BlankTubeForm {...props} sourceToggle={toggle} />
  ) : (
    <ImportTubeForm {...props} sourceToggle={toggle} />
  )
}

function TubeSourceToggle({
  value,
  onChange,
}: {
  value: TubeSource
  onChange: (value: TubeSource) => void
}) {
  const choices: { value: TubeSource; label: string }[] = [
    { value: "blank", label: "Blank" },
    { value: "import", label: "From export file" },
  ]
  return (
    <div
      role="radiogroup"
      aria-label="Start from"
      className="grid grid-cols-2 gap-1 border p-0.5"
    >
      {choices.map((choice) => (
        <Button
          key={choice.value}
          type="button"
          size="sm"
          role="radio"
          aria-checked={value === choice.value}
          variant={value === choice.value ? "secondary" : "ghost"}
          onClick={() => onChange(choice.value)}
        >
          {choice.value === "import" && <FileUpIcon data-icon="inline-start" />}
          {choice.label}
        </Button>
      ))}
    </div>
  )
}

type TubeFormProps = BodyProps & { sourceToggle: React.ReactNode }

function BlankTubeForm({ dialog, tree, close, sourceToggle }: TubeFormProps) {
  const { pending, error, run } = useServerAction()
  const { expand } = useExpandedFolders()
  const router = useRouter()
  const [enabled, setEnabled] = React.useState(true)
  const initialFolderId = dialog.kind === "createTube" ? dialog.folderId : null
  const options = flattenFolders(tree)

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const description = field(form, "description").trim()
    const target = field(form, "folder")
    const folderId = target && target !== ROOT ? target : null
    run(
      () =>
        createTubeAction({
          folderId,
          name: field(form, "name"),
          enabled,
          ...(description && { description }),
        }),
      (tube) => {
        if (folderId) expand([folderId])
        toast.success(`Tube “${tube.name}” created`)
        close()
        router.push(`/dashboard/tubes/${tube.id}`)
      }
    )
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>New tube</DialogTitle>
        <DialogDescription>
          A tube is a queue of items that agents can claim.
        </DialogDescription>
      </DialogHeader>
      {sourceToggle}
      <FieldGroup>
        {options.length > 0 && (
          <Field>
            <FieldLabel htmlFor="tube-folder">Folder</FieldLabel>
            <NativeSelect
              id="tube-folder"
              name="folder"
              className="w-full"
              defaultValue={initialFolderId ?? ROOT}
            >
              <NativeSelectOption value={ROOT}>
                None (top level)
              </NativeSelectOption>
              {options.map((o) => (
                <NativeSelectOption key={o.id} value={o.id}>
                  {`${"  ".repeat(o.depth)}${o.name}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="tube-name">Name</FieldLabel>
          <Input
            id="tube-name"
            name="name"
            autoFocus
            placeholder="e.g. Leads"
            maxLength={200}
            aria-invalid={error?.code === "validation_error" || undefined}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="tube-description">Description</FieldLabel>
          <Textarea
            id="tube-description"
            name="description"
            placeholder="Optional"
            maxLength={2000}
            rows={3}
          />
        </Field>
        <Field orientation="horizontal">
          <Switch
            id="tube-enabled"
            checked={enabled}
            onCheckedChange={(checked) => setEnabled(checked)}
          />
          <FieldLabel htmlFor="tube-enabled">
            Enabled
            <FieldDescription className="sr-only">
              Disabled tubes reject new items and claims
            </FieldDescription>
          </FieldLabel>
        </Field>
      </FieldGroup>
      <ActionError error={error} />
      <Footer pending={pending} label="Create tube" />
    </form>
  )
}

const ROOT = "__root__"

function CloneTubeForm({ dialog, tree, close }: BodyProps) {
  const { pending, error, run } = useServerAction()
  const { expand } = useExpandedFolders()
  const router = useRouter()
  const [includeItems, setIncludeItems] = React.useState(false)
  if (dialog.kind !== "cloneTube") return null
  const source = dialog.tube
  const options = flattenFolders(tree)

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const target = field(form, "folder")
    const folderId = target && target !== ROOT ? target : null
    run(
      () =>
        cloneTubeAction(source.id, {
          name: field(form, "name"),
          ...(options.length > 0 && { folderId }),
          includeItems,
        }),
      ({ tube, items }) => {
        if (tube.folderId) expand([tube.folderId])
        toast.success(
          includeItems
            ? `Tube “${tube.name}” created with ${items} item${items === 1 ? "" : "s"}`
            : `Tube “${tube.name}” created`
        )
        close()
        router.push(`/dashboard/tubes/${tube.id}`)
      }
    )
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Clone tube</DialogTitle>
        <DialogDescription>
          Creates a new tube with the description, enabled state, JSON schema
          and retry policy of “{source.name}”.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="clone-name">Name</FieldLabel>
          <Input
            id="clone-name"
            name="name"
            autoFocus
            defaultValue={`${source.name} (copy)`.slice(0, 200)}
            maxLength={200}
            aria-invalid={error?.code === "validation_error" || undefined}
          />
        </Field>
        {options.length > 0 && (
          <Field>
            <FieldLabel htmlFor="clone-folder">Folder</FieldLabel>
            <NativeSelect
              id="clone-folder"
              name="folder"
              className="w-full"
              defaultValue={source.folderId ?? ROOT}
            >
              <NativeSelectOption value={ROOT}>
                None (top level)
              </NativeSelectOption>
              {options.map((o) => (
                <NativeSelectOption key={o.id} value={o.id}>
                  {`${"  ".repeat(o.depth)}${o.name}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field orientation="horizontal">
          <Switch
            id="clone-items"
            checked={includeItems}
            onCheckedChange={(checked) => setIncludeItems(checked)}
          />
          <FieldLabel htmlFor="clone-items">
            Copy items
            <FieldDescription>
              Every item is copied as a new pending item (payload, metadata,
              tags, priority). Results, errors and history are not copied.
            </FieldDescription>
          </FieldLabel>
        </Field>
      </FieldGroup>
      <ActionError error={error} />
      <Footer pending={pending} label="Clone tube" />
    </form>
  )
}

type ImportFile =
  | { ok: true; name: string; data: TubeExport }
  | { ok: false; name: string; error: string }

/** Export file text → document, or a message explaining why not. */
function parseExportFile(name: string, text: string): ImportFile {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, name, error: "The file is not valid JSON" }
  }
  const parsed = TubeExportSchema.safeParse(json)
  if (parsed.success) return { ok: true, name, data: parsed.data }
  const issue = parsed.error.issues[0]
  const where = issue?.path.length ? ` (at ${issue.path.join(".")})` : ""
  return {
    ok: false,
    name,
    error:
      issue?.path[0] === "format" || issue?.path[0] === "version"
        ? "Not a MCPocket tube export (expected format “mcpocket.tube”, version 1)"
        : `Invalid tube export: ${issue?.message ?? "unknown error"}${where}`,
  }
}

function ImportTubeForm({ dialog, tree, close, sourceToggle }: TubeFormProps) {
  const { pending, error, run } = useServerAction()
  const { expand } = useExpandedFolders()
  const router = useRouter()
  const [file, setFile] = React.useState<ImportFile | null>(null)
  const [name, setName] = React.useState("")
  const [includeItems, setIncludeItems] = React.useState(true)
  const fileRef = React.useRef<HTMLInputElement>(null)
  const initialFolderId = dialog.kind === "createTube" ? dialog.folderId : null
  const options = flattenFolders(tree)
  const data = file?.ok ? file.data : null
  const itemCount = data?.items?.length ?? 0

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0]
    event.target.value = ""
    if (!chosen) return
    const parsed = parseExportFile(chosen.name, await chosen.text())
    setFile(parsed)
    if (parsed.ok) setName(parsed.data.tube.name)
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data) return
    const form = new FormData(event.currentTarget)
    const target = field(form, "folder")
    const folderId = target && target !== ROOT ? target : null
    run(
      () =>
        importTubeAction({
          data,
          name: name.trim() || data.tube.name,
          folderId,
          includeItems: includeItems && itemCount > 0,
        }),
      ({ tube, items, skippedNextTubes }) => {
        if (tube.folderId) expand([tube.folderId])
        toast.success(
          `Tube “${tube.name}” imported with ${items} item${items === 1 ? "" : "s"}`
        )
        if (skippedNextTubes.length > 0) {
          toast.warning(
            `Hand-off target${skippedNextTubes.length === 1 ? "" : "s"} not found here, not linked: ` +
              skippedNextTubes.map((t) => t.name || t.id).join(", ")
          )
        }
        close()
        router.push(`/dashboard/tubes/${tube.id}`)
      }
    )
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>New tube</DialogTitle>
        <DialogDescription>
          Restores a tube from a <code>.tube.json</code> file made with{" "}
          <strong>Export</strong>: settings, instructions, memory and items
          (status, results and errors included).
        </DialogDescription>
      </DialogHeader>
      {sourceToggle}
      <FieldGroup>
        <Field data-invalid={(file && !file.ok) || undefined}>
          <FieldLabel htmlFor="import-tube-file">Export file</FieldLabel>
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              id="import-tube-file"
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={onFile}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileRef.current?.click()}
              disabled={pending}
            >
              <FileUpIcon data-icon="inline-start" />
              Choose file
            </Button>
            {file && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {file.name}
              </span>
            )}
          </div>
          {file && !file.ok ? (
            <FieldError>{file.error}</FieldError>
          ) : data ? (
            <FieldDescription>
              {data.items === null
                ? "Settings only (exported without items)"
                : `${itemCount} item${itemCount === 1 ? "" : "s"}`}
              {data.tube.memory.length > 0 &&
                `, ${data.tube.memory.length} memory block${data.tube.memory.length === 1 ? "" : "s"}`}
              {data.tube.schemaDefinition && ", JSON schema"}
              {data.tube.instructions && ", instructions"}
            </FieldDescription>
          ) : null}
        </Field>
        {data && (
          <>
            <Field>
              <FieldLabel htmlFor="import-tube-name">Name</FieldLabel>
              <Input
                id="import-tube-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={200}
                aria-invalid={error?.code === "validation_error" || undefined}
              />
            </Field>
            {options.length > 0 && (
              <Field>
                <FieldLabel htmlFor="import-tube-folder">Folder</FieldLabel>
                <NativeSelect
                  id="import-tube-folder"
                  name="folder"
                  className="w-full"
                  defaultValue={initialFolderId ?? ROOT}
                >
                  <NativeSelectOption value={ROOT}>
                    None (top level)
                  </NativeSelectOption>
                  {options.map((o) => (
                    <NativeSelectOption key={o.id} value={o.id}>
                      {`${"  ".repeat(o.depth)}${o.name}`}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            )}
            {itemCount > 0 && (
              <Field orientation="horizontal">
                <Switch
                  id="import-tube-items"
                  checked={includeItems}
                  onCheckedChange={(checked) => setIncludeItems(checked)}
                />
                <FieldLabel htmlFor="import-tube-items">
                  Import items
                  <FieldDescription>
                    Items keep their status, result and timestamps; items that
                    were processing come back as pending. History is not
                    included.
                  </FieldDescription>
                </FieldLabel>
              </Field>
            )}
          </>
        )}
      </FieldGroup>
      <ActionError error={error} />
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={pending || !data}>
          {pending ? "Importing…" : "Import tube"}
        </Button>
      </DialogFooter>
    </form>
  )
}

function MoveForm({ dialog, tree, close }: BodyProps) {
  const { pending, error, run } = useServerAction()
  const { expand } = useExpandedFolders()
  const options = flattenFolders(tree)
  const isFolder = dialog.kind === "moveFolder"
  const subject =
    dialog.kind === "moveFolder"
      ? { ...dialog.folder, noun: "folder", parent: dialog.folder.parentId }
      : dialog.kind === "moveTube"
        ? { ...dialog.tube, noun: "tube", parent: dialog.tube.folderId }
        : dialog.kind === "moveEndpoint"
          ? {
              ...dialog.endpoint,
              noun: "endpoint",
              parent: dialog.endpoint.folderId,
            }
          : null
  if (!subject) return null
  const currentParent = subject.parent

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const target = field(new FormData(event.currentTarget), "target")
    if (!subject) return
    const targetId = target === ROOT ? null : target
    run<unknown>(
      () =>
        dialog.kind === "moveFolder"
          ? moveFolderAction(subject.id, targetId)
          : dialog.kind === "moveEndpoint"
            ? moveEndpointAction(subject.id, targetId)
            : moveTubeAction(subject.id, targetId),
      () => {
        if (targetId) expand([targetId])
        toast.success(
          `Moved “${subject.name}” to ${folderPath(tree, targetId)}`
        )
        close()
      }
    )
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Move {subject.noun}</DialogTitle>
        <DialogDescription>
          “{subject.name}” is in {folderPath(tree, currentParent)}
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="move-target">Destination</FieldLabel>
        <NativeSelect
          id="move-target"
          name="target"
          className="w-full"
          defaultValue={currentParent ?? ROOT}
        >
          <NativeSelectOption value={ROOT}>
            {isFolder ? "/ (root)" : "None (top level)"}
          </NativeSelectOption>
          {options.map((o) => (
            <NativeSelectOption
              key={o.id}
              value={o.id}
              disabled={isFolder && o.id === subject.id}
            >
              {`${"  ".repeat(o.depth)}${o.name}`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {isFolder && (
          <FieldDescription>
            A folder cannot be moved into itself or one of its subfolders.
          </FieldDescription>
        )}
      </Field>
      <ActionError error={error} />
      <Footer pending={pending} label="Move" />
    </form>
  )
}

function DeleteConfirm({ dialog, close }: BodyProps) {
  const { pending, error, run } = useServerAction()
  const router = useRouter()
  const pathname = usePathname()
  const isFolder = dialog.kind === "deleteFolder"
  const subject =
    dialog.kind === "deleteFolder"
      ? { ...dialog.folder, noun: "folder", href: null }
      : dialog.kind === "deleteTube"
        ? {
            ...dialog.tube,
            noun: "tube",
            href: `/dashboard/tubes/${dialog.tube.id}`,
          }
        : dialog.kind === "deleteEndpoint"
          ? {
              ...dialog.endpoint,
              noun: "endpoint",
              href: endpointHref(dialog.endpoint.id),
            }
          : null
  // A "not empty" conflict turns the dialog into a second, explicit
  // confirmation that also deletes the contents.
  const notEmpty = error?.code === "conflict" ? error : null
  if (!subject) return null

  function onConfirm() {
    if (!subject) return
    const withContents = notEmpty !== null
    run<unknown>(
      () =>
        dialog.kind === "deleteFolder"
          ? deleteFolderAction(subject.id, { recursive: withContents })
          : dialog.kind === "deleteEndpoint"
            ? deleteEndpointAction(subject.id)
            : deleteTubeAction(subject.id, { force: withContents }),
      () => {
        toast.success(`Deleted “${subject.name}”`)
        close()
        if (
          subject.href &&
          (pathname === subject.href || pathname.startsWith(`${subject.href}/`))
        ) {
          router.push("/dashboard")
        }
      }
    )
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Delete {subject.noun}?</DialogTitle>
        <DialogDescription>
          “{subject.name}” will be permanently deleted.
        </DialogDescription>
      </DialogHeader>
      {notEmpty ? (
        <div
          role="alert"
          className="border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"
        >
          <p className="font-medium">
            This {subject.noun} is not empty
            {describeContents(notEmpty.details)}.
          </p>
          <p>
            {isFolder
              ? "All subfolders, tubes (with their items) and AI endpoints (with their execution history) will be permanently deleted as well."
              : "All of its items will be permanently deleted as well."}{" "}
            This cannot be undone.
          </p>
        </div>
      ) : (
        <ActionError error={error} />
      )}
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
          {pending ? "Deleting…" : notEmpty ? "Delete everything" : "Delete"}
        </Button>
      </DialogFooter>
    </div>
  )
}
