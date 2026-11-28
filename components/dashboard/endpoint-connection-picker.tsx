"use client"

import Link from "next/link"
import * as React from "react"

import { listAiConnectionOptionsAction } from "@/app/dashboard/actions"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import type { ErrorInfo } from "@mcpocket/core/services/errors"
import type { AiConnectionOption } from "@mcpocket/core/services/ai-connections"

export const AI_CONNECTIONS_HREF = "/dashboard/ai/connections"

/** Provider connections for the picker, loaded once when mounted. */
export function useConnectionOptions(): {
  options: AiConnectionOption[] | null
  error: ErrorInfo | null
} {
  const [state, setState] = React.useState<{
    options: AiConnectionOption[] | null
    error: ErrorInfo | null
  }>({ options: null, error: null })
  React.useEffect(() => {
    let live = true
    listAiConnectionOptionsAction().then(
      (result) => {
        if (!live) return
        setState(
          result.ok
            ? { options: result.data, error: null }
            : { options: [], error: result.error }
        )
      },
      () => live && setState({ options: [], error: null })
    )
    return () => {
      live = false
    }
  }, [])
  return state
}

/** "No connections yet" hint: link for admins, otherwise who to ask. */
export function NoConnectionsHint({
  canManageConnections,
}: {
  canManageConnections: boolean
}) {
  return (
    <FieldDescription>
      An endpoint calls its model through a provider connection (OpenRouter,
      OpenAI, Ollama, …), and none exists yet.{" "}
      {canManageConnections ? (
        <>
          <Link href={AI_CONNECTIONS_HREF}>Add a connection</Link> first.
        </>
      ) : (
        "Ask an admin to add one under AI → Connections."
      )}
    </FieldDescription>
  )
}

/**
 * Connection `<select>` (controlled). `options === null` = still loading.
 * A current id that is not listed (deleted connection) stays selectable as
 * "Unknown connection" so the stored value is visible.
 */
export function ConnectionPicker({
  id,
  value,
  onChange,
  options,
  error,
  canManageConnections,
  disabled,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  options: AiConnectionOption[] | null
  error?: string
  canManageConnections: boolean
  disabled?: boolean
}) {
  const missing =
    value !== "" && options !== null && !options.some((o) => o.id === value)
  const none = options !== null && options.length === 0
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id}>Connection</FieldLabel>
      <NativeSelect
        id={id}
        className="w-full"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled || options === null || (none && !missing)}
        aria-invalid={!!error || undefined}
      >
        <NativeSelectOption value="" disabled>
          {options === null
            ? "Loading connections…"
            : none
              ? "No connections"
              : "Choose a connection"}
        </NativeSelectOption>
        {missing && (
          <NativeSelectOption value={value}>
            {`Unknown connection (${value.slice(0, 8)}…)`}
          </NativeSelectOption>
        )}
        {options?.map((o) => (
          <NativeSelectOption key={o.id} value={o.id}>
            {o.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {error ? (
        <FieldError>{error}</FieldError>
      ) : none ? (
        <NoConnectionsHint canManageConnections={canManageConnections} />
      ) : canManageConnections && options !== null ? (
        <FieldDescription>
          Base URL and API key live in the connection.{" "}
          <Link href={AI_CONNECTIONS_HREF}>Manage connections</Link>
        </FieldDescription>
      ) : null}
    </Field>
  )
}
