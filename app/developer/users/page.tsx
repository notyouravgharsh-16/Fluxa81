export const dynamic = 'force-dynamic';
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, Td, Th } from "@/components/ui/table";
import { DeveloperPortalLayout } from "@/layouts/developer-portal-layout";
import { 
  listPlatformUsers,
  setUserStatusAction,
  deleteUserAction,
} from "@/services/developer/platform-service";
import { Users, Search, Pause, Play, Trash2 } from "lucide-react";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const data = await listPlatformUsers(await searchParams, undefined);
  return (
    <DeveloperPortalLayout>
      <section className="grid gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight text-foreground flex items-center gap-2.5">
            <Users className="size-5 text-accent-cyan" />
            Platform-Wide Users
          </h1>
          <p className="text-xs text-muted-foreground">
            Search every account across all tenants and platform roles. Manage login statuses or delete users.
          </p>
        </div>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <form className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input name="q" placeholder="Search email or name..." className="pl-10" />
              </div>
              <Button type="submit" size="sm" className="h-10 px-5">Search</Button>
            </form>
          </CardContent>
        </Card>

        {/* Mobile View: Cards */}
        <div className="grid gap-3 sm:hidden">
          {data.users.map((user) => (
            <div key={user.id} className="rounded-xl border border-white/[0.06] bg-surface/70 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate">{user.email}</p>
                  <p className="text-xs text-muted-foreground">{user.name ?? "No display name"}</p>
                </div>
                <Badge tone={user.status === "ACTIVE" ? "success" : "magenta"} className="shrink-0 text-[9px]">
                  {user.status}
                </Badge>
              </div>

              <div className="text-xs text-muted-foreground border-t border-white/[0.04] pt-2">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-0.5">Memberships</span>
                {user.memberships.map((m) => `${m.organization.name} · ${m.role.name}`).join(", ") || "—"}
              </div>

              <div className="flex items-center justify-between text-xs font-mono text-muted-foreground border-t border-white/[0.04] pt-2">
                <span>Jobs: <strong className="text-foreground">{user._count.customerJobs}</strong> created / <strong className="text-foreground">{user._count.assignedJobs}</strong> assigned</span>
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-white/[0.04]">
                {user.status === "ACTIVE" ? (
                  <form action={setUserStatusAction} className="flex-1">
                    <input type="hidden" name="userId" value={user.id} />
                    <input type="hidden" name="status" value="SUSPENDED" />
                    <Button size="sm" variant="secondary" type="submit" className="w-full text-[11px] h-8 gap-1.5">
                      <Pause className="size-3" /> Pause
                    </Button>
                  </form>
                ) : (
                  <form action={setUserStatusAction} className="flex-1">
                    <input type="hidden" name="userId" value={user.id} />
                    <input type="hidden" name="status" value="ACTIVE" />
                    <Button size="sm" variant="success" type="submit" className="w-full text-[11px] h-8 gap-1.5">
                      <Play className="size-3" /> Resume
                    </Button>
                  </form>
                )}
                <form action={deleteUserAction}>
                  <input type="hidden" name="userId" value={user.id} />
                  <Button size="sm" variant="danger" type="submit" className="h-8 px-2.5" aria-label="Delete user">
                    <Trash2 className="size-3.5" />
                  </Button>
                </form>
              </div>
            </div>
          ))}
        </div>

        {/* Tablet & Desktop View: Table */}
        <div className="hidden sm:block">
          <Table>
            <thead>
              <tr>
                <Th>User</Th>
                <Th>Status</Th>
                <Th>Memberships</Th>
                <Th>Customer Jobs</Th>
                <Th>Assigned Jobs</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <tr key={user.id} className="hover:bg-white/[0.02] transition-colors">
                  <Td>
                    <div className="font-medium text-foreground">{user.email}</div>
                    <span className="text-xs text-muted-foreground">
                      {user.name ?? "No display name"}
                    </span>
                  </Td>
                  <Td>
                    <Badge tone={user.status === "ACTIVE" ? "success" : "magenta"} className="text-[9px]">
                      {user.status}
                    </Badge>
                  </Td>
                  <Td className="text-xs text-muted-foreground max-w-[200px] truncate">
                    {user.memberships
                      .map((m) => `${m.organization.name} · ${m.role.name}`)
                      .join(", ") || "—"}
                  </Td>
                  <Td className="font-mono text-xs">{user._count.customerJobs}</Td>
                  <Td className="font-mono text-xs">{user._count.assignedJobs}</Td>
                  <Td className="text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {user.status === "ACTIVE" ? (
                        <form action={setUserStatusAction}>
                          <input type="hidden" name="userId" value={user.id} />
                          <input type="hidden" name="status" value="SUSPENDED" />
                          <Button size="sm" variant="secondary" type="submit" className="h-8 text-xs">
                            Pause
                          </Button>
                        </form>
                      ) : (
                        <form action={setUserStatusAction}>
                          <input type="hidden" name="userId" value={user.id} />
                          <input type="hidden" name="status" value="ACTIVE" />
                          <Button size="sm" variant="success" type="submit" className="h-8 text-xs">
                            Resume
                          </Button>
                        </form>
                      )}
                      <form action={deleteUserAction}>
                        <input type="hidden" name="userId" value={user.id} />
                        <Button size="sm" variant="danger" type="submit" className="h-8 px-2" aria-label="Delete user">
                          <Trash2 className="size-3.5" />
                        </Button>
                      </form>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>

        <div className="flex items-center justify-between text-xs text-muted-foreground font-mono">
          <span>{data.total} records total</span>
          <span>Page {data.page} of {data.pageCount || 1}</span>
        </div>
      </section>
    </DeveloperPortalLayout>
  );
}
