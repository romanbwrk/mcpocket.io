"use client"

import { FolderInputIcon, Trash2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { ExplorerEndpoint } from "@/lib/dashboard/explorer"

import { useExplorer } from "./explorer-dialogs"

/** Move / Delete buttons of the endpoint page (the explorer's dialogs). */
export function EndpointActions({ endpoint }: { endpoint: ExplorerEndpoint }) {
  const { openDialog, permissions } = useExplorer()
  if (!permissions.manageStructure) return null
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => openDialog({ kind: "moveEndpoint", endpoint })}
      >
        <FolderInputIcon data-icon="inline-start" />
        Move
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="text-destructive"
        onClick={() => openDialog({ kind: "deleteEndpoint", endpoint })}
      >
        <Trash2Icon data-icon="inline-start" />
        Delete
      </Button>
    </>
  )
}
