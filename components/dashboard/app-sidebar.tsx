"use client"

import {
  BotIcon,
  CableIcon,
  HistoryIcon,
  ImageIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  PlugIcon,
  SparklesIcon,
  UserIcon,
  WebhookIcon,
  type LucideIcon,
} from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"

import { logout } from "@/app/login/actions"
import { BrandLogo } from "@/components/brand"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar"

import { useExplorer } from "./explorer-dialogs"
import { FolderTree } from "./folder-tree"

type NavLink = {
  href: string
  label: string
  icon: LucideIcon
  match: (path: string) => boolean
  /** Shown only to users who manage access (admin pages). */
  adminOnly?: boolean
}

type NavItem = NavLink & { children?: NavLink[] }

const under = (base: string) => (path: string) =>
  path === base || path.startsWith(`${base}/`)

/**
 * Primary dashboard navigation; `match` decides the active state.
 */
export const DASHBOARD_NAV: NavItem[] = [
  {
    href: "/dashboard",
    label: "Overview",
    icon: LayoutDashboardIcon,
    match: (path: string) => path === "/dashboard",
  },
  {
    href: "/dashboard/agents",
    label: "Agents",
    icon: BotIcon,
    match: (path: string) =>
      path === "/dashboard/agents" || path.startsWith("/dashboard/agents/"),
  },
  {
    href: "/dashboard/media",
    label: "Media",
    icon: ImageIcon,
    match: (path: string) => path === "/dashboard/media",
  },
  {
    href: "/dashboard/access",
    label: "Access",
    icon: KeyRoundIcon,
    match: (path: string) => path === "/dashboard/access",
  },
  {
    href: "/dashboard/mcp",
    label: "MCP",
    icon: PlugIcon,
    match: (path: string) => path === "/dashboard/mcp",
  },
  {
    // AI section (ai-endpoints); the endpoints themselves live in the tree.
    href: "/dashboard/ai/history",
    label: "AI",
    icon: SparklesIcon,
    match: under("/dashboard/ai"),
    children: [
      {
        href: "/dashboard/ai/history",
        label: "History",
        icon: HistoryIcon,
        match: under("/dashboard/ai/history"),
      },
      {
        href: "/dashboard/ai/connections",
        label: "Connections",
        icon: CableIcon,
        match: under("/dashboard/ai/connections"),
        adminOnly: true,
      },
    ],
  },
  {
    href: "/dashboard/webhooks",
    label: "Webhooks",
    icon: WebhookIcon,
    match: (path: string) => path === "/dashboard/webhooks",
  },
]

export function AppSidebar({ username }: { username: string }) {
  const pathname = usePathname()
  const { isMobile, setOpenMobile } = useSidebar()
  const { permissions } = useExplorer()
  const visible = (link: NavLink) => !link.adminOnly || permissions.manageAccess
  const closeMobile = () => isMobile && setOpenMobile(false)

  return (
    <Sidebar>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/dashboard" />}>
              <BrandLogo showTagline />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarSeparator className="mx-0" />
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {DASHBOARD_NAV.filter(visible).map((item) => (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    isActive={
                      item.match(pathname) &&
                      !item.children?.some((child) => child.match(pathname))
                    }
                    render={<Link href={item.href} onClick={closeMobile} />}
                  >
                    <item.icon />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                  {item.children && (
                    <SidebarMenuSub>
                      {item.children.filter(visible).map((child) => (
                        <SidebarMenuSubItem key={child.href}>
                          <SidebarMenuSubButton
                            isActive={child.match(pathname)}
                            render={
                              <Link href={child.href} onClick={closeMobile} />
                            }
                          >
                            <child.icon />
                            <span>{child.label}</span>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                    </SidebarMenuSub>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <FolderTree />
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem className="flex items-center gap-1">
            <div className="flex min-w-0 flex-1 items-center gap-2 px-2 text-xs">
              <UserIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate" title="Signed in as">
                {username}
              </span>
            </div>
            <form action={logout}>
              <SidebarMenuButton
                type="submit"
                className="w-auto"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOutIcon />
                <span>Sign out</span>
              </SidebarMenuButton>
            </form>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
