"use client"

import { useSyncExternalStore } from "react"

import type { PlaygroundRun } from "@/lib/dashboard/ai-playground"
import type { EndpointFormFields } from "@/lib/dashboard/ai-endpoints"
import type { AiEndpointFormat } from "@mcpocket/core/domain/schemas"

/**
 * Per-endpoint, in-memory client state shared by the endpoint tabs
 * (ai-endpoints/08), so switching between Configuration and Playground keeps
 * the work in progress:
 *
 * - the configuration editor's unsaved draft (`base` = the saved fields it
 *   started from, so a draft of an older version is dropped), which the
 *   playground flags because it runs the saved configuration;
 * - the playground's input text and last run.
 *
 * Module state, written only from effects / event handlers (never during
 * render, so nothing leaks between requests on the server); a full reload
 * starts empty, matching the server render.
 */

export type EndpointDraft = {
  base: EndpointFormFields
  fields: EndpointFormFields
}

export type PlaygroundState = {
  input: string
  /** Format the input was typed for (text vs JSON editor). */
  inputFormat: AiEndpointFormat
  run: PlaygroundRun | null
}

const drafts = new Map<string, EndpointDraft>()
const playgrounds = new Map<string, PlaygroundState>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Unsaved editor fields of an endpoint (`fields: null` = no draft). */
export function setEndpointDraft(
  endpointId: string,
  base: EndpointFormFields,
  fields: EndpointFormFields | null
) {
  const current = drafts.get(endpointId)
  if (!fields) {
    if (!current) return
    drafts.delete(endpointId)
  } else {
    if (current?.base === base && current.fields === fields) return
    drafts.set(endpointId, { base, fields })
  }
  listeners.forEach((l) => l())
}

/** The draft fields, if they were started from `saved` (same values). */
export function restoreEndpointDraft(
  endpointId: string,
  saved: EndpointFormFields
): EndpointFormFields | null {
  const draft = drafts.get(endpointId)
  if (!draft) return null
  const sameBase = (Object.keys(saved) as (keyof EndpointFormFields)[]).every(
    (k) => draft.base[k] === saved[k]
  )
  return sameBase ? draft.fields : null
}

/** Subscribes to an endpoint's editor draft (server snapshot: none). */
export function useEndpointDraft(endpointId: string): EndpointDraft | null {
  return useSyncExternalStore(
    subscribe,
    () => drafts.get(endpointId) ?? null,
    () => null
  )
}

export function getPlaygroundState(endpointId: string): PlaygroundState | null {
  return playgrounds.get(endpointId) ?? null
}

export function setPlaygroundState(endpointId: string, state: PlaygroundState) {
  playgrounds.set(endpointId, state)
}
