import Link from "next/link"

import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { tubeViewHref, type TubeViewQuery } from "@/lib/dashboard/tube-query"
import type { PageResult } from "@mcpocket/core/domain/pagination"
import type { Item } from "@mcpocket/core/domain/schemas"

import { ItemRow } from "./item-row"
import { ItemStatusBadge } from "./item-status"
import { ListPagination } from "./list-pagination"
import { UtcTime } from "./utc-time"

const MAX_TAGS = 3

/**
 * Paginated item table of the tube view. Rows carry `data-item-id`; clicking
 * a row (or its ID link) opens the item inspector via `?item=<id>`.
 */
export function ItemTable({
  pathname,
  query,
  page,
}: {
  pathname: string
  query: TubeViewQuery
  page: PageResult<Item>
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ID</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Priority</TableHead>
              <TableHead>Tags</TableHead>
              <TableHead>Agent</TableHead>
              <TableHead className="text-right">Attempts</TableHead>
              <TableHead>Created (UTC)</TableHead>
              <TableHead>Updated (UTC)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.data.map((item) => (
              <ItemRow
                key={item.id}
                itemId={item.id}
                selected={query.item === item.id}
                href={tubeViewHref(pathname, query, { item: item.id })}
              >
                <TableCell>
                  <Link
                    href={tubeViewHref(pathname, query, { item: item.id })}
                    scroll={false}
                    className="font-mono text-[0.7rem] underline-offset-2 hover:underline"
                    title={`Inspect ${item.id}`}
                  >
                    {item.id.slice(0, 8)}
                  </Link>
                </TableCell>
                <TableCell>
                  <ItemStatusBadge status={item.status} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {item.priority}
                </TableCell>
                <TableCell>
                  <div className="flex max-w-56 gap-1">
                    {item.tags.slice(0, MAX_TAGS).map((tag) => (
                      <Badge key={tag} variant="secondary">
                        {tag}
                      </Badge>
                    ))}
                    {item.tags.length > MAX_TAGS && (
                      <Badge variant="outline" title={item.tags.join(", ")}>
                        +{item.tags.length - MAX_TAGS}
                      </Badge>
                    )}
                    {item.tags.length === 0 && (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="max-w-40 truncate">
                  {item.assignedAgent ?? (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {item.attempts}
                </TableCell>
                <TableCell>
                  <UtcTime iso={item.createdAt} />
                </TableCell>
                <TableCell>
                  <UtcTime iso={item.updatedAt} />
                </TableCell>
              </ItemRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ListPagination
        page={page.page}
        count={page.data.length}
        current={query.page}
        hrefFor={(patch) => tubeViewHref(pathname, query, patch)}
      />
    </div>
  )
}
