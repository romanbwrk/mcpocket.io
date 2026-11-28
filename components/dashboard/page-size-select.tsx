"use client"

import { useRouter } from "next/navigation"
import * as React from "react"

import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"

/**
 * Rows-per-page picker of a URL-driven list: each option carries the href of
 * that page size (built by the list's own query helper, which resets to
 * page 1).
 */
export function PageSizeSelect({
  value,
  options,
}: {
  value: number
  options: { size: number; href: string }[]
}) {
  const router = useRouter()
  const [, startTransition] = React.useTransition()
  return (
    <NativeSelect
      size="sm"
      name="limit"
      aria-label="Rows per page"
      value={value}
      onChange={(e) => {
        const option = options.find((o) => o.size === Number(e.target.value))
        if (!option) return
        startTransition(() => router.push(option.href, { scroll: false }))
      }}
    >
      {options.map(({ size }) => (
        <NativeSelectOption key={size} value={size}>
          {size} / page
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}
