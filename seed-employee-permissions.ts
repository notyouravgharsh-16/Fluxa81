import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main() {
  const role = await prisma.role.findUnique({ where: { key: 'EMPLOYEE' } });
  if (role) {
    const p1 = await prisma.permission.upsert({ where: { key: 'print_queue.read' }, create: { key: 'print_queue.read', name: 'Read queue', scope: 'ORGANIZATION', description: 'Read queue' }, update: {} });
    await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: p1.id } }, create: { roleId: role.id, permissionId: p1.id }, update: {} });
  }
}
main().catch(console.error).finally(() => prisma.$disconnect());
