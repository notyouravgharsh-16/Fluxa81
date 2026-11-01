import { prisma } from "@/database/client";

const LIVE_WINDOW_MS = 120_000;

export async function resolveLivePrinter(input: {
  organizationId: string;
  employeeId: string;
  explicitPrinterId?: string | null;
}) {
  const { organizationId, employeeId, explicitPrinterId } = input;
  const membership = await prisma.membership.findFirst({
    where: { organizationId, userId: employeeId, status: "ACTIVE", deletedAt: null },
    select: { defaultPrinterId: true },
  });
  // An explicitly selected printer is a routing contract. Never substitute the
  // employee default when that selection is stale or offline; release must
  // preserve the selection instead of silently printing on an unrelated device.
  const candidateIds = explicitPrinterId
    ? [explicitPrinterId]
    : membership?.defaultPrinterId
      ? [membership.defaultPrinterId]
      : [];
  for (const id of candidateIds) {
    const printer = await prisma.printer.findFirst({
      where: {
        id, organizationId, deletedAt: null, status: "ONLINE",
        OR: [
          { connector: { status: "ONLINE", lastSeenAt: { gte: new Date(Date.now() - LIVE_WINDOW_MS) } } },
          { connectorId: null, lastSeenAt: { gte: new Date(Date.now() - LIVE_WINDOW_MS) } },
        ],
      },
      include: { connector: true },
    });
    if (printer) return printer;
  }
  return null;
}

export async function setEmployeeDefaultPrinter(organizationId: string, employeeId: string, printerId: string) {
  const printer = await prisma.printer.findFirst({
    where: { id: printerId, organizationId, deletedAt: null },
    include: { connector: true },
  });
  if (!printer) throw new Error("PRINTER_NOT_FOUND");
  await prisma.membership.updateMany({
    where: { organizationId, userId: employeeId, status: "ACTIVE", deletedAt: null },
    data: { defaultPrinterId: printer.id },
  });
  return printer;
}
