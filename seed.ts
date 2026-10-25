import { PrismaClient } from '@prisma/client';
import { hashPassword } from './services/auth/password';

const prisma = new PrismaClient();

async function main() {
  const orgName = "Surya Stationery & Xerox";
  const orgAddress = "Shop No, Sai Vihar Chawl, 4, Main Road, near W E Highway, Devipada, Borivali East, Mumbai, Maharashtra 400066";
  const email = "employee@fluxa.com";
  const password = "Harsh1234";

  // Create organization
  const org = await prisma.organization.create({
    data: {
      name: orgName,
      slug: orgName.toLowerCase().replace(/[^a-z0-9]/g, '-'),
      OrganizationSettings: {
        create: {
          metadata: { address: orgAddress }
        }
      }
    }
  });

  // Ensure role exists
  let role = await prisma.role.findUnique({ where: { key: 'EMPLOYEE' } });
  if (!role) {
    role = await prisma.role.create({
        data: {
            key: 'EMPLOYEE',
            name: 'Employee',
            scope: 'ORGANIZATION',
            isSystem: true
        }
    });
  }

  // Create User
  const user = await prisma.user.create({
    data: {
      email,
      name: "Employee",
      passwordHash: hashPassword(password),
      memberships: {
        create: {
          organizationId: org.id,
          roleId: role.id
        }
      }
    }
  });

  console.log('Seed successful:', { org, user });
}

main().catch(console.error).finally(() => prisma.$disconnect());
