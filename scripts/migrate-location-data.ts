import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function migrate() {
  console.log("Starting location data migration...");

  const settings = await prisma.organizationSettings.findMany({
    select: {
      id: true,
      organizationId: true,
      metadata: true,
    },
  });

  console.log(`Found ${settings.length} organization settings records.`);

  for (const record of settings) {
    const metadata = record.metadata as any;
    if (!metadata) continue;

    const latRaw = metadata.latitude;
    const lngRaw = metadata.longitude;

    if (latRaw === undefined || lngRaw === undefined) {
      console.log(`Skipping org ${record.organizationId}: No coordinates in metadata.`);
      continue;
    }

    const latitude = typeof latRaw === "number" ? latRaw : parseFloat(latRaw);
    const longitude = typeof lngRaw === "number" ? lngRaw : parseFloat(lngRaw);

    if (isNaN(latitude) || isNaN(longitude)) {
      console.log(`Skipping org ${record.organizationId}: Invalid coordinates (${latRaw}, ${lngRaw}).`);
      continue;
    }

    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      console.log(`Skipping org ${record.organizationId}: Coordinates out of range (${latitude}, ${longitude}).`);
      continue;
    }

    console.log(`Migrating org ${record.organizationId}: (${latitude}, ${longitude})`);

    await prisma.organizationSettings.update({
      where: { id: record.id },
      data: {
        latitude: latitude,
        longitude: longitude,
        locationSource: "MANUAL", // Defaulting to manual for existing metadata
        locationVerifiedAt: new Date(),
      },
    });
  }

  console.log("Migration complete.");
}

migrate()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
