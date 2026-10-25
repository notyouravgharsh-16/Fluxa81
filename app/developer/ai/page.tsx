import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MetricCard } from "@/components/ui/metric-card";
import { Table, Td, Th } from "@/components/ui/table";
import { DeveloperPortalLayout } from "@/layouts/developer-portal-layout";
import { getPlatformAiDashboard } from "@/services/ai/ai-service";
import { Brain } from "lucide-react";

export const dynamic = "force-dynamic";

function formatDate(value?: Date | null) {
  return value
    ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(value)
    : "Never";
}

export default async function DeveloperAiPage() {
  const dashboard = await getPlatformAiDashboard();
  const failed = dashboard.errors.length;
  const totalRequests = dashboard.requests.length;
  const totalModels = (dashboard.providers as any[]).reduce(
    (sum: number, provider: any) => sum + (provider.models?.length || 0),
    0,
  );

  return (
    <DeveloperPortalLayout>
      <section className="grid gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl sm:text-2xl font-black text-foreground uppercase tracking-tight flex items-center gap-2.5">
            <Brain className="size-5 text-accent-cyan" />
            AI Operations & Models Engine
          </h1>
          <p className="text-xs text-muted-foreground">
            Platform-wide AI inference provider status, model health, token quotas, and execution diagnostics.
          </p>
        </div>

        {/* 2 cols mobile, 4 desktop */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
          <MetricCard label="Active Providers" value={String(dashboard.providers.length)} tone="cyan" />
          <MetricCard label="Registered Models" value={String(totalModels)} tone="info" />
          <MetricCard label="Recent Inferences" value={String(totalRequests)} tone="success" />
          <MetricCard label="Error Count" value={String(failed)} tone={failed > 0 ? "danger" : "info"} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Provider Registry Status</CardTitle>
            <CardDescription>
              Global orchestrator and tenant-scoped inference endpoint health.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {dashboard.providers.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Provider</Th>
                    <Th>Scope</Th>
                    <Th>Status</Th>
                    <Th>Models</Th>
                    <Th>Latest Health</Th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.providers.map((provider: any) => (
                    <tr key={provider.id} className="hover:bg-white/[0.02] transition-colors">
                      <Td className="font-semibold text-foreground">{provider.name}</Td>
                      <Td className="text-xs text-muted-foreground">{provider.organizationId ? "Tenant" : "Platform"}</Td>
                      <Td>
                        <Badge tone={provider.status === "ACTIVE" ? "success" : "warning"} className="text-[9px]">
                          {provider.status}
                        </Badge>
                      </Td>
                      <Td className="font-mono text-xs">{provider.models?.length || 0}</Td>
                      <Td className="text-xs font-mono">
                        <span className={provider.healthChecks?.[0]?.status === "HEALTHY" ? "text-success" : "text-muted-foreground"}>
                          {provider.healthChecks?.[0]?.status ?? "UNKNOWN"}
                        </span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <p className="text-xs text-muted-foreground py-4 text-center">
                No AI providers have been registered yet.
              </p>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-6 xl:grid-cols-2">
          {/* Request logs */}
          <Card>
            <CardHeader>
              <CardTitle>Inference Request Stream</CardTitle>
              <CardDescription>
                Recent platform AI request metadata with tenant isolation.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {dashboard.requests.length ? (
                <Table>
                  <thead>
                    <tr>
                      <Th>Tenant</Th>
                      <Th>Feature</Th>
                      <Th>Status</Th>
                      <Th>Provider</Th>
                      <Th className="hidden sm:table-cell">Created</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.requests.map((request: any) => (
                      <tr key={request.id} className="hover:bg-white/[0.02] transition-colors">
                        <Td className="text-xs font-medium text-foreground">{request.organization?.name || "Platform"}</Td>
                        <Td className="text-xs font-mono text-muted-foreground">{request.featureKey}</Td>
                        <Td>
                          <Badge tone={request.status === "SUCCESS" ? "success" : "danger"} className="text-[8px] py-0">
                            {request.status}
                          </Badge>
                        </Td>
                        <Td className="text-xs text-muted-foreground">{request.provider?.name ?? "Unassigned"}</Td>
                        <Td className="text-xs text-muted-foreground hidden sm:table-cell font-mono">{formatDate(request.createdAt)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              ) : (
                <p className="text-xs text-muted-foreground py-4 text-center">No AI request logs recorded yet.</p>
              )}
            </CardContent>
          </Card>

          {/* Error logs */}
          <Card>
            <CardHeader>
              <CardTitle>Error Diagnostics</CardTitle>
              <CardDescription>Failed and timed-out AI inference telemetry.</CardDescription>
            </CardHeader>
            <CardContent>
              {dashboard.errors.length ? (
                <Table>
                  <thead>
                    <tr>
                      <Th>Tenant</Th>
                      <Th>Code</Th>
                      <Th>Diagnostic</Th>
                      <Th className="hidden sm:table-cell">Timestamp</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.errors.map((request: any) => (
                      <tr key={request.id} className="hover:bg-white/[0.02] transition-colors">
                        <Td className="text-xs font-medium text-foreground">{request.organization?.name || "Platform"}</Td>
                        <Td className="text-xs font-mono text-danger">{request.errorCode ?? "AI_ERROR"}</Td>
                        <Td className="text-xs text-muted-foreground truncate max-w-[180px]">{request.errorMessage ?? "Request failed."}</Td>
                        <Td className="text-xs text-muted-foreground hidden sm:table-cell font-mono">{formatDate(request.createdAt)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              ) : (
                <p className="text-xs text-muted-foreground py-4 text-center">Zero AI runtime errors logged.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </section>
    </DeveloperPortalLayout>
  );
}
