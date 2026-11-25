"use client"

import { DownloadIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { exportTubeAction } from "@/app/dashboard/actions"
import { Button } from "@/components/ui/button"
import { tubeExportFileName } from "@mcpocket/core/domain/tube-export"

/**
 * Tube header "Export" button: downloads the whole tube (settings,
 * instructions, memory and items with their state) as `<name>.tube.json`,
 * which "Import tube" in the explorer turns back into a tube.
 */
export function ExportTubeButton({ tubeId }: { tubeId: string }) {
  const [pending, startTransition] = React.useTransition()

  function onClick() {
    startTransition(async () => {
      try {
        const result = await exportTubeAction(tubeId)
        if (!result.ok) {
          toast.error(result.error.message)
          return
        }
        const data = result.data
        const blob = new Blob([JSON.stringify(data, null, 2)], {
          type: "application/json",
        })
        const url = URL.createObjectURL(blob)
        const link = document.createElement("a")
        link.href = url
        link.download = tubeExportFileName(data.tube.name)
        document.body.append(link)
        link.click()
        link.remove()
        URL.revokeObjectURL(url)
        const count = data.items?.length ?? 0
        toast.success(
          `Exported “${data.tube.name}” with ${count} item${count === 1 ? "" : "s"}`
        )
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Export failed")
      }
    })
  }

  return (
    <Button
      size="sm"
      variant="outline"
      title="Download this tube (settings, instructions, memory and items) as JSON"
      onClick={onClick}
      disabled={pending}
    >
      <DownloadIcon />
      {pending ? "Exporting…" : "Export"}
    </Button>
  )
}
