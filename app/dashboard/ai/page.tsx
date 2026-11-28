import { redirect } from "next/navigation"

import { AI_HISTORY_PATH } from "@/lib/dashboard/ai-history"

/** `/dashboard/ai` → the execution history (open to every dashboard user). */
export default function AiPage() {
  redirect(AI_HISTORY_PATH)
}
