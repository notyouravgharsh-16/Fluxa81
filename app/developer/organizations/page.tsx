export const dynamic = 'force-dynamic';
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { DeveloperPortalLayout } from "@/layouts/developer-portal-layout";
import {
  impersonateOrganizationAction,
  listPlatformOrganizations,
  setOrganizationStatusAction,
  deleteOrganizationAction,
} from "@/services/developer/platform-service";
import { EditOrganizationDialog } from "@/components/developer/edit-organization-dialog";
import { Building2, Search, UserCheck, Trash2, CheckCircle2, AlertCircle } from "lucide-react";

export default async function DeveloperOrganizationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const resolvedParams = await searchParams;
  const data = await listPlatformOrganizations(resolvedParams);
  
  return (
    <DeveloperPortalLayout>
      <section className="grid gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight text-foreground flex items-center gap-2.5">
            <Building2 className="size-5 text-accent-cyan" />
            Global Organizations
          </h1>
          <p className="text-xs text-muted-foreground">
            View, suspend, restore, archive, and impersonate tenants with audit logging.
          </p>
        </div>

        {resolvedParams.updated_org && (
          <div className="flex items-center gap-2.5 bg-success/10 border border-success/20 text-success p-3.5 rounded-xl text-xs font-semibold">
            <CheckCircle2 className="size-4 shrink-0" /> Organization updated successfully.
          </div>
        )}
        {resolvedParams.error === "slug_taken" && (
          <div className="flex items-center gap-2.5 bg-danger/10 border border-danger/20 text-danger p-3.5 rounded-xl text-xs font-semibold">
            <AlertCircle className="size-4 shrink-0" /> This tenant slug is already in use. Please choose a unique one.
          </div>
        )}
        {resolvedParams.error && resolvedParams.error !== "slug_taken" && (
          <div className="flex items-center gap-2.5 bg-danger/10 border border-danger/20 text-danger p-3.5 rounded-xl text-xs font-semibold">
            <AlertCircle className="size-4 shrink-0" /> Failed to update organization. Please check the inputs and try again.
          </div>
        )}

        <Card>
          <CardContent className="p-4 sm:p-5">
            <form className="grid gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              <div className="relative sm:col-span-2 md:col-span-2">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input name="q" placeholder="Search organizations..." defaultValue={resolvedParams.q ?? ""} className="pl-10" />
              </div>
              <Select name="status" defaultValue={resolvedParams.status ?? "all"}>
                <option value="all">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="ARCHIVED">Archived</option>
              </Select>
              <Button type="submit" size="sm" className="h-10">Filter</Button>
            </form>
          </CardContent>
        </Card>

        {/* Mobile View: Cards */}
        <div className="grid gap-3 sm:hidden">
          {data.organizations.map((org) => (
            <div key={org.id} className="rounded-xl border border-white/[0.06] bg-surface/70 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-foreground">{org.name}</p>
                  <p className="text-xs font-mono text-muted-foreground">{org.slug}</p>
                </div>
                <Badge tone={org.status === "ACTIVE" ? "success" : org.status === "SUSPENDED" ? "danger" : "warning"} className="text-[9px]">
                  {org.status}
                </Badge>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono bg-white/[0.02] p-2 rounded-lg border border-white/[0.03]">
                <div>
                  <span className="text-[9px] uppercase font-bold text-muted-foreground block">Members</span>
                  <span className="font-bold text-foreground">{org._count.memberships}</span>
                </div>
                <div>
                  <span className="text-[9px] uppercase font-bold text-muted-foreground block">Jobs</span>
                  <span className="font-bold text-foreground">{org._count.printJobs}</span>
                </div>
                <div>
                  <span className="text-[9px] uppercase font-bold text-muted-foreground block">Printers</span>
                  <span className="font-bold text-foreground">{org._count.printers}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.04]">
                <EditOrganizationDialog organization={org} />
                <form action={impersonateOrganizationAction} className="flex-1">
                  <input type="hidden" name="organizationId" value={org.id} />
                  <Button size="sm" variant="secondary" type="submit" className="w-full text-xs h-8 gap-1">
                    <UserCheck className="size-3" /> Impersonate
                  </Button>
                </form>
                {org.status !== "ACTIVE" ? (
                  <form action={setOrganizationStatusAction}>
                    <input type="hidden" name="organizationId" value={org.id} />
                    <input type="hidden" name="status" value="ACTIVE" />
                    <Button size="sm" variant="success" type="submit" className="text-[10px] h-8">
                      Activate
                    </Button>
                  </form>
                ) : (
                  <form action={setOrganizationStatusAction}>
                    <input type="hidden" name="organizationId" value={org.id} />
                    <input type="hidden" name="status" value="SUSPENDED" />
                    <Button size="sm" variant="ghost" type="submit" className="text-[10px] h-8 text-warning hover:text-warning hover:bg-warning/10">
                      Suspend
                    </Button>
                  </form>
                )}
                <form action={deleteOrganizationAction}>
                  <input type="hidden" name="organizationId" value={org.id} />
                  <Button size="sm" variant="danger" type="submit" className="h-8 px-2" aria-label="Delete organization">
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
                <Th>Organization</Th>
                <Th>Status</Th>
                <Th>Members</Th>
                <Th>Jobs</Th>
                <Th>Printers</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {data.organizations.map((org) => (
                <tr key={org.id} className="hover:bg-white/[0.02] transition-colors">
                  <Td>
                    <div className="font-semibold text-foreground">{org.name}</div>
                    <span className="text-xs font-mono text-muted-foreground">{org.slug}</span>
                  </Td>
                  <Td>
                    <Badge tone={org.status === "ACTIVE" ? "success" : org.status === "SUSPENDED" ? "danger" : "warning"} className="text-[9px]">
                      {org.status}
                    </Badge>
                  </Td>
                  <Td className="font-mono text-xs">{org._count.memberships}</Td>
                  <Td className="font-mono text-xs">{org._count.printJobs}</Td>
                  <Td className="font-mono text-xs">{org._count.printers}</Td>
                  <Td className="text-right">
                    <div className="flex items-center justify-end gap-1.5 flex-wrap">
                      <EditOrganizationDialog organization={org} />
                      <form action={impersonateOrganizationAction}>
                        <input type="hidden" name="organizationId" value={org.id} />
                        <Button size="sm" variant="secondary" type="submit" className="h-8 text-xs">
                          Impersonate
                        </Button>
                      </form>
                      {org.status !== "ACTIVE" ? (
                        <form action={setOrganizationStatusAction}>
                          <input type="hidden" name="organizationId" value={org.id} />
                          <input type="hidden" name="status" value="ACTIVE" />
                          <Button size="sm" variant="success" type="submit" className="h-8 text-[10px]">
                            Active
                          </Button>
                        </form>
                      ) : (
                        <form action={setOrganizationStatusAction}>
                          <input type="hidden" name="organizationId" value={org.id} />
                          <input type="hidden" name="status" value="SUSPENDED" />
                          <Button size="sm" variant="ghost" type="submit" className="h-8 text-[10px] text-warning hover:text-warning">
                            Suspend
                          </Button>
                        </form>
                      )}
                      <form action={deleteOrganizationAction}>
                        <input type="hidden" name="organizationId" value={org.id} />
                        <Button size="sm" variant="danger" type="submit" className="h-8 px-2" aria-label="Delete organization">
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
          <span>{data.total} organizations total</span>
          <span>Page {data.page} of {data.pageCount || 1}</span>
        </div>
      </section>
    </DeveloperPortalLayout>
  );
}
