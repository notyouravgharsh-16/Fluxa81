export const dynamic = 'force-dynamic';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, Td, Th } from "@/components/ui/table";
import { DeveloperPortalLayout } from "@/layouts/developer-portal-layout";
import { prisma } from "@/database/client";
import Link from "next/link";
import { CreateOrganizationForm } from "@/components/developer/create-organization-form";
import { EditOrganizationDialog } from "@/components/developer/edit-organization-dialog";
import {
  getGlobalSettings,
  upsertGlobalSettingAction,
  createMasterUserAction,
} from "@/services/developer/platform-service";
import { AlertCircle, CheckCircle2, Settings as SettingsIcon, ShieldCheck, KeyRound, MessageCircle } from "lucide-react";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const settings = await getGlobalSettings();
  
  // Fetch all organizations in the system to bind users
  const organizations = await prisma.organization.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: { OrganizationSettings: true }
  });

  return (
    <DeveloperPortalLayout>
      <section className="grid gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight text-foreground flex items-center gap-2.5">
            <SettingsIcon className="size-5 text-accent-cyan" />
            Developer Platform Configuration
          </h1>
          <p className="text-xs text-muted-foreground">
            Manage global key-value registry, tenant branch infrastructure, and super-admin credentials.
          </p>
        </div>
        
        {/* Alerts for action feedback */}
        {params.created_org && (
          <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-3.5 text-success text-xs font-semibold">
            <CheckCircle2 className="size-4 shrink-0" />
            <p>Organization tenant registered successfully!</p>
          </div>
        )}
        {params.updated_org && (
          <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-3.5 text-success text-xs font-semibold">
            <CheckCircle2 className="size-4 shrink-0" />
            <p>Organization details updated successfully!</p>
          </div>
        )}
        {params.created_user && (
          <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-3.5 text-success text-xs font-semibold">
            <CheckCircle2 className="size-4 shrink-0" />
            <p>User account registered successfully with active membership role!</p>
          </div>
        )}
        {params.error && (
          <div className="flex flex-col gap-1 rounded-xl border border-danger/30 bg-danger/10 p-3.5 text-danger text-xs">
            <div className="flex items-center gap-2.5 font-semibold">
              <AlertCircle className="size-4 shrink-0" />
              <p>Error: {params.error.replace("_", " ")}</p>
            </div>
            {params.details && (
              <p className="text-[10px] opacity-80 ml-6.5 font-mono break-all">
                {params.details}
              </p>
            )}
          </div>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          
          {/* Column 1: Organizations & Settings */}
          <div className="space-y-6">
            
            {/* ADD ORGANIZATION CARD */}
            <CreateOrganizationForm />

            {/* GLOBAL SETTINGS CARD */}
            <Card>
              <CardHeader>
                <CardTitle>Platform Registry Key-Value</CardTitle>
                <CardDescription>
                  Direct raw key-value database overrides.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form action={upsertGlobalSettingAction} className="grid gap-3">
                  <Input
                    name="key"
                    placeholder="setting.key (e.g. system.maintenance)"
                    required
                  />
                  <Input
                    name="value"
                    placeholder="JSON string or scalar value"
                    required
                  />
                  <Button type="submit" variant="secondary" className="w-full text-xs">
                    Save Key Record
                  </Button>
                </form>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-white/[0.06]">
                  <Link href="/developer/whatsapp">
                    <Button variant="secondary" className="w-full text-[11px] h-9 font-semibold uppercase tracking-wider gap-2">
                      <MessageCircle className="size-3.5 text-accent-cyan" />
                      WhatsApp Config
                    </Button>
                  </Link>
                  <Link href="/developer/secrets">
                    <Button variant="secondary" className="w-full text-[11px] h-9 font-semibold uppercase tracking-wider gap-2">
                      <KeyRound className="size-3.5 text-accent-cyan" />
                      Manage Secrets
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>

          </div>

          {/* Column 2: User Creation */}
          <div>
            <Card className="h-full">
              <CardHeader>
                <CardTitle>Register User & Assign Role</CardTitle>
                <CardDescription>
                  Instantly provision an operator, customer, employee, or system administrator account.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form action={createMasterUserAction} className="space-y-3.5">
                  
                  <div className="space-y-1.5">
                    <label className="text-[10px] uppercase tracking-wider font-bold text-accent-cyan block">
                      Full Name
                    </label>
                    <Input
                      name="name"
                      placeholder="e.g. Rahul Sharma"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] uppercase tracking-wider font-bold text-accent-cyan block">
                      Email Address
                    </label>
                    <Input
                      name="email"
                      type="email"
                      placeholder="name@example.com"
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] uppercase tracking-wider font-bold text-accent-cyan block">
                      Password (Min 8 Characters)
                    </label>
                    <Input
                      name="password"
                      type="password"
                      placeholder="••••••••"
                      required
                      minLength={8}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] uppercase tracking-wider font-bold text-accent-cyan block">
                      User Type / Role
                    </label>
                    <select
                      name="type"
                      required
                      className="w-full h-10 bg-black/40 border border-white/[0.08] text-foreground text-xs rounded-xl px-3 outline-none focus:border-accent-cyan/50 transition-colors"
                    >
                      <option value="customer" className="bg-[#0b0e14]">Customer (Orders / Prints)</option>
                      <option value="employee" className="bg-[#0b0e14]">Employee (Operator / Printer Shop staff)</option>
                      <option value="admin" className="bg-[#0b0e14]">Platform Administrator (System-wide)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] uppercase tracking-wider font-bold text-accent-cyan block">
                      Assign to Organization Branch
                    </label>
                    <select
                      name="organizationId"
                      className="w-full h-10 bg-black/40 border border-white/[0.08] text-foreground text-xs rounded-xl px-3 outline-none focus:border-accent-cyan/50 transition-colors"
                    >
                      <option value="" className="bg-[#0b0e14]">-- Auto-assigned default organization --</option>
                      {organizations.map((org) => (
                        <option key={org.id} value={org.id} className="bg-[#0b0e14]">
                          {org.name} ({org.slug})
                        </option>
                      ))}
                    </select>
                  </div>

                  <Button type="submit" className="w-full h-11 text-xs uppercase tracking-wider mt-2">
                    Provision Account
                  </Button>

                </form>
              </CardContent>
            </Card>
          </div>

        </div>

        {/* ORGANIZATION MANAGEMENT */}
        <Card>
          <CardHeader>
            <CardTitle>Organization Management</CardTitle>
            <CardDescription>
              Manage tenant branch physical addresses and precision geospatial coordinates.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0 sm:p-6">
            {/* Mobile View: Cards */}
            <div className="grid gap-2.5 p-4 sm:hidden">
              {organizations.map((org) => (
                <div key={org.id} className="rounded-xl border border-white/[0.06] bg-surface/50 p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground">{org.name}</p>
                      <p className="text-[10px] text-muted-foreground font-mono">{org.slug}</p>
                    </div>
                    <EditOrganizationDialog organization={org} />
                  </div>
                  <div className="text-xs font-mono text-muted-foreground border-t border-white/[0.04] pt-2">
                    {org.OrganizationSettings?.latitude && org.OrganizationSettings?.longitude ? (
                      <span className="text-success text-[11px]">
                        Geo: {Number(org.OrganizationSettings.latitude).toFixed(4)}, {Number(org.OrganizationSettings.longitude).toFixed(4)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground/60 italic text-[10px]">No coordinates set</span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop View: Table */}
            <div className="hidden sm:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Name</Th>
                    <Th>Tenant Slug</Th>
                    <Th>Coordinates</Th>
                    <Th className="text-right">Actions</Th>
                  </tr>
                </thead>
                <tbody>
                  {organizations.map((org) => (
                    <tr key={org.id} className="hover:bg-white/[0.02] transition-colors">
                      <Td>
                        <div className="font-semibold text-foreground text-xs">{org.name}</div>
                        <span className="text-[9px] text-muted-foreground font-mono opacity-50 uppercase">{org.id}</span>
                      </Td>
                      <Td className="text-xs font-mono text-muted-foreground">{org.slug}</Td>
                      <Td>
                        {org.OrganizationSettings?.latitude && org.OrganizationSettings?.longitude ? (
                          <span className="text-xs font-mono text-success">
                            {Number(org.OrganizationSettings.latitude).toFixed(4)}, {Number(org.OrganizationSettings.longitude).toFixed(4)}
                          </span>
                        ) : (
                          <span className="text-[10px] text-muted-foreground/60 italic">No coordinates set</span>
                        )}
                      </Td>
                      <Td className="text-right">
                        <EditOrganizationDialog organization={org} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </CardContent>
        </Card>

        {/* System Database Configuration Records */}
        <Card>
          <CardHeader>
            <CardTitle>System Database Configuration Records</CardTitle>
            <CardDescription>Live settings database table entries</CardDescription>
          </CardHeader>
          <CardContent className="p-0 sm:p-6">
            <div className="p-4 sm:p-0">
              <Table>
                <thead>
                  <tr>
                    <Th>Key</Th>
                    <Th>Value</Th>
                    <Th className="hidden sm:table-cell">Updated</Th>
                  </tr>
                </thead>
                <tbody>
                  {settings.length === 0 ? (
                    <tr>
                      <Td colSpan={3} className="text-center text-muted-foreground text-xs py-6">
                        No platform settings records found.
                      </Td>
                    </tr>
                  ) : (
                    settings.map((s) => (
                      <tr key={s.id} className="hover:bg-white/[0.02] transition-colors">
                        <Td className="text-xs text-foreground font-mono font-medium">{s.key}</Td>
                        <Td className="text-xs text-muted-foreground font-mono truncate max-w-[200px] sm:max-w-xs">{JSON.stringify(s.value)}</Td>
                        <Td className="text-xs text-muted-foreground hidden sm:table-cell font-mono">{s.updatedAt.toLocaleString()}</Td>
                      </tr>
                    ))
                  )}
                </tbody>
              </Table>
            </div>
          </CardContent>
        </Card>

      </section>
    </DeveloperPortalLayout>
  );
}
