import { Badge } from "@/components/ui/badge"
import type { AiExecutionStatus } from "@mcpocket/core/domain/schemas"

/** Succeeded / Failed badge of an AI endpoint execution. */
export function ExecutionStatusBadge({
  status,
}: {
  status: AiExecutionStatus
}) {
  return status === "succeeded" ? (
    <Badge
      variant="outline"
      className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
    >
      Succeeded
    </Badge>
  ) : (
    <Badge variant="destructive">Failed</Badge>
  )
}
