const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

async function main() {
  try {
    await prisma.printJob.create({
      data: {
        id: "a6c39cc7-0f68-4b86-96cf-3d945f77caac-2",
        organizationId: "cmsywdka9OOOls63sp296le44",
        customerUserId: "cmslr42rwo003s64pqjuaw01h",
        title: "9705248cb27912172864c125baea6c6b",
        description: null,
        copies: 1,
        color: false,
        duplex: false,
        pageCount: 1,
        estimatedCost: 2.36,
        otpCode: "123456",
        otpCodeHash: "hash",
        otpGeneratedAt: new Date(),
        metadata: {
          uploadConfiguration: {
            paperSize: "A4",
            orientation: "portrait",
            pageRange: null,
            paperQuality: "standard",
            specialInstructions: null,
            fileHistory: null,
          },
        },
        events: {
          create: { 
            actorUserId: "cmslr42rwo003s64pqjuaw01h", 
            toStatus: "PROCESSING", 
            note: "Print job created and processing started." 
          },
        },
        status: "PROCESSING",
        activities: {
          create: {
            organizationId: "cmsywdka9OOOls63sp296le44",
            userId: "cmslr42rwo003s64pqjuaw01h",
            action: "print_job.created",
            description: `Created print job title`,
          },
        },
        otpHistory: {
          create: {
            code: "123456",
            codeHash: "hash",
            generatedByUserId: "cmslr42rwo003s64pqjuaw01h",
            expiresAt: new Date(),
          },
        },
        files: undefined,
      },
    });
    console.log("Success");
  } catch (e) {
    console.error(e.message);
  } finally {
    await prisma.$disconnect();
  }
}

main();
