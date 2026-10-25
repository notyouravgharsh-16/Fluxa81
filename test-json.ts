import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function main() {
  try {
    await prisma.printJobEvent.create({
      data: {
        printJobId: "dummy",
        toStatus: "FAILED",
        metadata: {
          printAttemptId: undefined,
          spoolerJobId: undefined,
          errorStage: undefined,
          errorCode: undefined,
        }
      }
    });
  } catch (e: any) {
    console.error(e.name, e.message);
  }
}
main();
