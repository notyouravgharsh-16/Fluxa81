import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";

function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

const prisma = new PrismaClient();

async function main() {
  const fluxaMain = await prisma.organization.upsert({
    where: { slug: "fluxa-main" },
    update: {},
    create: {
      name: "FLUXA Hub",
      slug: "fluxa-main",
      status: "ACTIVE",
      OrganizationSettings: {
        create: {
          displayName: "FLUXA Hub Main",
          supportEmail: "support@fluxa.com",
        },
      },
    },
  });

  const orgName = "Sawant Printing Press";
  const orgSlug = "sawant-printing-press";
  const orgAddress = "Sawant Printing Press, Devipada, Borivali East, Mumbai, Maharashtra 400066";
  const email = "fluxa1408@gmail.com";
  const password = "Harsh1234";

  let sawantOrg = await prisma.organization.findUnique({ where: { slug: orgSlug } });
  if (!sawantOrg) {
    sawantOrg = await prisma.organization.create({
      data: {
        name: orgName,
        slug: orgSlug,
        status: "ACTIVE",
        OrganizationSettings: {
          create: {
            displayName: orgName,
            metadata: { address: orgAddress },
          },
        },
      },
    });
    console.log("Created Organization:", sawantOrg);
  } else {
    console.log("Organization already exists:", sawantOrg);
  }

  let role = await prisma.role.findUnique({ where: { key: "EMPLOYEE" } });
  if (!role) {
    role = await prisma.role.create({
      data: {
        key: "EMPLOYEE",
        name: "Employee",
        scope: "ORGANIZATION",
        isSystem: true,
      },
    });
    console.log("Created Role EMPLOYEE:", role);
  }

  let user = await prisma.user.findUnique({ where: { email } });
  const passwordHash = hashPassword(password);

  if (!user) {
    user = await prisma.user.create({
      data: {
        email,
        name: "Sawant Employee",
        passwordHash,
        status: "ACTIVE",
        memberships: {
          create: {
            organizationId: sawantOrg.id,
            roleId: role.id,
            status: "ACTIVE",
          },
        },
      },
    });
    console.log("Created User:", user);
  } else {
    user = await prisma.user.update({
      where: { email },
      data: {
        passwordHash,
        name: "Sawant Employee",
      },
    });
    console.log("Updated User:", user);
  }

  console.log({ fluxaMain, sawantOrg, user });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
