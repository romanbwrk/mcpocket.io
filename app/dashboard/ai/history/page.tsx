import { ExecutionHistory } from "@/components/dashboard/execution-history"
import { getUserServices } from "@/lib/auth/server"
import { AI_HISTORY_PATH, parseHistoryQuery } from "@/lib/dashboard/ai-history"

export const metadata = { title: "AI execution history" }

/**
 * Execution history across all AI endpoints (ai-endpoints/09): filterable,
 * searchable, paginated; `?execution=<id>` opens the inspector. All view
 * state lives in the URL (`lib/dashboard/ai-history.ts`, REST filter names).
 */
export default async function AiHistoryPage({
  searchParams,
}: PageProps<"/dashboard/ai/history">) {
  const [services, rawQuery] = await Promise.all([
    getUserServices(),
    searchParams,
  ])
  const query = parseHistoryQuery(rawQuery)

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">
          Execution history
        </h1>
        <p className="text-xs text-muted-foreground">
          Every call of an AI endpoint — from the playground, REST or MCP — with
          its input, result, usage, cost and timing. Times are UTC.
        </p>
      </div>
      <ExecutionHistory
        services={services}
        pathname={AI_HISTORY_PATH}
        query={query}
      />
    </div>
  )
}
