import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import Link from "next/link"

import { Button } from "@/components/ui/button"
import { PAGE_SIZES } from "@/lib/dashboard/tube-query"
import type { PageResult } from "@mcpocket/core/domain/pagination"

import { PageSizeSelect } from "./page-size-select"

/**
 * Footer of a paginated, URL-driven dashboard list (tube items, execution
 * history): `from–to of total`, rows-per-page picker and previous / next
 * links. `hrefFor` builds the list URL for a page number or a page size.
 */
export function ListPagination({
  page,
  count,
  current,
  hrefFor,
}: {
  page: PageResult<unknown>["page"]
  /** Rows on this page. */
  count: number
  /** 1-based page number from the URL. */
  current: number
  hrefFor: (patch: { page: number } | { limit: number }) => string
}) {
  const { offset, limit, total } = page
  const pages = Math.max(1, Math.ceil(total / limit))
  const from = total === 0 ? 0 : offset + 1
  const to = Math.min(offset + count, total)
  const prev = current > 1 ? Math.min(current - 1, pages) : null
  const next = current < pages ? current + 1 : null

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span className="tabular-nums" data-testid="page-range">
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <PageSizeSelect
          value={limit}
          options={PAGE_SIZES.map((size) => ({
            size,
            href: hrefFor({ limit: size }),
          }))}
        />
        <span className="tabular-nums">
          Page {Math.min(current, pages)} / {pages}
        </span>
        <PageLink
          href={prev === null ? null : hrefFor({ page: prev })}
          label="Previous page"
        >
          <ChevronLeftIcon />
        </PageLink>
        <PageLink
          href={next === null ? null : hrefFor({ page: next })}
          label="Next page"
        >
          <ChevronRightIcon />
        </PageLink>
      </div>
    </div>
  )
}

function PageLink({
  href,
  label,
  children,
}: {
  href: string | null
  label: string
  children: React.ReactNode
}) {
  if (!href) {
    return (
      <Button size="icon-sm" variant="outline" disabled aria-label={label}>
        {children}
      </Button>
    )
  }
  return (
    <Button
      size="icon-sm"
      variant="outline"
      aria-label={label}
      render={<Link href={href} scroll={false} />}
      nativeButton={false}
    >
      {children}
    </Button>
  )
}
