export const dynamic = 'force-dynamic';
import { EmployeePortalLayout } from "@/layouts/employee-portal-layout";
import { prisma } from "@/database/client";
import { requireEmployeeContext } from "@/services/employee/employee-service";
import { EmployeePrintersClient } from "@/components/employee/employee-printers-client";
import { serializeData } from "@/lib/serialization";
import { AlertCircle } from "lucide-react";
import { cleanupStalePrinters } from "@/services/printers/printer-service";
import { isNonPrinterHardware } from "@/services/connector/printer-heartbeat-utils";

export default async function PrintersPage() {
  try {
    const { user, membership, organization } = await requireEmployeeContext();

    // 0. Synchronize staleness and sanitize non-printer devices
    await cleanupStalePrinters(organization.id);

    // 1. Fetch registered printers for this organization
    const printers = await prisma.printer.findMany({
      where: { organizationId: organization.id, deletedAt: null },
      include: {
        _count: { select: { printJobs: { where: { status: { in: ["QUEUED", "PRINTING", "WAITING_FOR_PRINTER"] } } } } },
        connector: true,
      },
      orderBy: [{ status: "asc" }, { isDefault: "desc" }, { name: "asc" }],
    });

    const genuinePrinters = (printers || []).filter((p) => !isNonPrinterHardware(p));

    // 1b. Fetch connectors for this organization
    const connectors = await prisma.connector.findMany({
      where: { organizationId: organization.id },
      orderBy: { lastSeenAt: "desc" }
    });

    // 2. Fetch active print jobs in the organization to feed the global queue table
    const jobs = await prisma.printJob.findMany({
      where: { 
        organizationId: organization.id,
        status: { notIn: ["CANCELLED", "FAILED"] }
      },
      include: { 
        customerUser: true,
        printer: true 
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    });

    // 3. Ensure a Workspace Token (API Key) exists for this organization
    let workspaceTokenObj = await prisma.organizationApiKey.findFirst({
      where: { organizationId: organization.id },
      orderBy: { createdAt: "desc" }
    });

    if (!workspaceTokenObj) {
      const crypto = require("crypto");
      // Format: FLX-TOK-XXXX-PRN
      const randStr = crypto.randomBytes(4).toString("hex").toUpperCase().slice(0, 4);
      const generatedToken = `FLX-TOK-${randStr}-PRN`;
      
      workspaceTokenObj = await prisma.organizationApiKey.create({
        data: {
          organizationId: organization.id,
          name: "Default Workspace Token",
          key: generatedToken
        }
      });
    }

    // 4. Prevent Client Component serialization crashes
    const serializedPrinters = serializeData(genuinePrinters);
    const serializedJobs = serializeData(jobs);
    const serializedConnectors = serializeData(connectors);

    return (
      <EmployeePortalLayout profile={{ user: { name: user.name, email: user.email }, organization: { name: organization.name }, role: { name: membership.role.name } }}>
        <EmployeePrintersClient 
          initialPrinters={serializedPrinters} 
          initialJobs={serializedJobs}
          initialConnectors={serializedConnectors}
          organizationName={organization.name}
          workspaceToken={workspaceTokenObj.key}

          defaultPrinterId={(membership as any)?.defaultPrinterId ?? null}
        />
      </EmployeePortalLayout>
    );
  } catch (error: any) {
    console.error("Error in PrintersPage:", error);
    return (
      <EmployeePortalLayout>
        <div className="rounded-[24px] border border-danger/35 bg-danger/10 p-6 flex gap-4 text-danger">
          <AlertCircle className="size-6 shrink-0" />
          <div>
            <h3 className="font-black text-white uppercase tracking-wider text-sm mb-1">Access Restricted</h3>
            <p className="text-xs">{error.message || "Could not retrieve printing network statistics."}</p>
          </div>
        </div>
      </EmployeePortalLayout>
    );
  }
}
