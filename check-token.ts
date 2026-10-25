import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main() {
  const token = await prisma.organizationApiKey.findFirst({ where: { key: 'FLX-TOK-71BE-PRN' } });
  console.log(token);
}
main().catch(console.error).finally(() => prisma.$disconnect());
