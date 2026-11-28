"use client"

import { Autocomplete } from "@base-ui/react"
import * as React from "react"

import { listAiConnectionModelsAction } from "@/app/dashboard/actions"
import {
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { AiConnectionModels } from "@mcpocket/core/services/ai-connections"

// One `/models` request per connection per page load.
const cache = new Map<string, Promise<AiConnectionModels>>()

function loadModels(connectionId: string): Promise<AiConnectionModels> {
  let pending = cache.get(connectionId)
  if (!pending) {
    pending = listAiConnectionModelsAction(connectionId).then(
      (result) =>
        result.ok
          ? result.data
          : { supported: false as const, message: result.error.message },
      () => ({ supported: false as const, message: "Could not load models" })
    )
    // A failure is retried next time the connection is picked.
    pending.then((r) => !r.supported && cache.delete(connectionId))
    cache.set(connectionId, pending)
  }
  return pending
}

/** Models of `connectionId`: `null` while loading or without a connection. */
function useConnectionModels(connectionId: string) {
  const [state, setState] = React.useState<{
    connectionId: string
    models: AiConnectionModels | null
  }>({ connectionId: "", models: null })
  React.useEffect(() => {
    if (!connectionId) return
    let live = true
    loadModels(connectionId).then(
      (models) => live && setState({ connectionId, models })
    )
    return () => {
      live = false
    }
  }, [connectionId])
  const models = state.connectionId === connectionId ? state.models : null
  return { models, loading: !!connectionId && models === null }
}

const LIMIT = 100

type ModelOption = { id: string; name: string | null }

/** Every whitespace-separated word must occur in the id or the name. */
function matchesModel(model: ModelOption, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = `${model.id} ${model.name ?? ""}`.toLowerCase()
  return words.every((w) => haystack.includes(w))
}

/**
 * Model field (controlled). Always a free-text model id; when the
 * connection's provider lists its models (`GET /models`) typing filters them
 * (by id and name, word by word) in a dropdown, and picking one fills the id.
 * Ids the provider does not list can still be typed.
 */
export function ModelPicker({
  id,
  connectionId,
  value,
  onChange,
  error,
  disabled,
}: {
  id: string
  connectionId: string
  value: string
  onChange: (value: string) => void
  error?: string
  disabled?: boolean
}) {
  const { models, loading } = useConnectionModels(connectionId)
  const list = models?.supported ? models.models : null

  let description: React.ReactNode
  if (loading) {
    description = "Loading the connection's models…"
  } else if (list) {
    description = `Type to filter the ${list.length} models the connection offers, or enter any model id.`
  } else if (models && !models.supported) {
    description = `This connection doesn't list its models (${models.message}); type the model id.`
  } else {
    description = "Model id as the provider names it, e.g. openai/gpt-4o-mini."
  }

  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id}>Model</FieldLabel>
      {list ? (
        <Autocomplete.Root
          items={list}
          value={value}
          onValueChange={(next) => onChange(next)}
          itemToStringValue={(m: ModelOption) => m.id}
          filter={(m: ModelOption, query) => matchesModel(m, query)}
          limit={LIMIT}
          openOnInputClick
          disabled={disabled}
        >
          <ComboboxInput
            id={id}
            placeholder="Search models or type an id"
            spellCheck={false}
            className="w-full font-mono"
            disabled={disabled}
            aria-invalid={!!error || undefined}
          />
          <ComboboxContent>
            <ComboboxEmpty>
              No listed model matches; the typed id is used.
            </ComboboxEmpty>
            <ComboboxList>
              {(m: ModelOption) => (
                <Autocomplete.Item
                  key={m.id}
                  value={m}
                  className="relative flex w-full cursor-default flex-col items-start gap-0.5 rounded-none px-2 py-1.5 text-xs outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  <span className="font-mono">{m.id}</span>
                  {m.name && m.name !== m.id && (
                    <span className="text-muted-foreground">{m.name}</span>
                  )}
                </Autocomplete.Item>
              )}
            </ComboboxList>
          </ComboboxContent>
        </Autocomplete.Root>
      ) : (
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="e.g. openai/gpt-4o-mini"
          maxLength={200}
          spellCheck={false}
          className="font-mono"
          disabled={disabled}
          aria-invalid={!!error || undefined}
        />
      )}
      {error ? (
        <FieldError>{error}</FieldError>
      ) : (
        <FieldDescription>{description}</FieldDescription>
      )}
    </Field>
  )
}
