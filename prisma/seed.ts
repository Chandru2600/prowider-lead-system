import { PrismaClient, SubscriptionStatus } from "@prisma/client";

const SERVICES = [
  {
    code: "SERVICE_1",
    name: "Service 1",
    description: "Mandatory: Provider 1. Optional rotation: Providers 2, 3, 4.",
    mandatoryCodes: ["PROVIDER_1"],
    optionalCodes: ["PROVIDER_2", "PROVIDER_3", "PROVIDER_4"],
  },
  {
    code: "SERVICE_2",
    name: "Service 2",
    description: "Mandatory: Provider 5. Optional rotation: Providers 6, 7, 8.",
    mandatoryCodes: ["PROVIDER_5"],
    optionalCodes: ["PROVIDER_6", "PROVIDER_7", "PROVIDER_8"],
  },
  {
    code: "SERVICE_3",
    name: "Service 3",
    description: "Mandatory: Providers 1 & 4. Optional rotation: Providers 2, 3, 5, 6, 7, 8.",
    mandatoryCodes: ["PROVIDER_1", "PROVIDER_4"],
    optionalCodes: [
      "PROVIDER_2",
      "PROVIDER_3",
      "PROVIDER_5",
      "PROVIDER_6",
      "PROVIDER_7",
      "PROVIDER_8",
    ],
  },
] as const;

const PROVIDERS = Array.from({ length: 8 }, (_, idx) => {
  const num = idx + 1;
  return {
    code: `PROVIDER_${num}`,
    name: `Provider ${num}`,
    email: `provider${num}@prowider.example.com`,
  };
});

export async function seedDatabase(prisma: PrismaClient) {
  const serviceMap = new Map<string, string>();
  for (const svc of SERVICES) {
    const record = await prisma.service.upsert({
      where: { code: svc.code },
      update: {
        name: svc.name,
        description: svc.description,
      },
      create: {
        code: svc.code,
        name: svc.name,
        description: svc.description,
      },
    });
    serviceMap.set(svc.code, record.id);
  }

  const providerMap = new Map<string, string>();
  for (const prov of PROVIDERS) {
    const record = await prisma.provider.upsert({
      where: { code: prov.code },
      update: {
        name: prov.name,
        email: prov.email,
      },
      create: {
        code: prov.code,
        name: prov.name,
        email: prov.email,
        active: true,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        monthlyQuota: 10,
        leadsReceived: 0,
      },
    });
    providerMap.set(prov.code, record.id);
  }

  for (const svc of SERVICES) {
    const serviceId = serviceMap.get(svc.code)!;

    for (const code of svc.mandatoryCodes) {
      const providerId = providerMap.get(code)!;
      await prisma.providerService.upsert({
        where: { providerId_serviceId: { providerId, serviceId } },
        update: { isMandatory: true },
        create: { providerId, serviceId, isMandatory: true },
      });
    }

    for (const code of svc.optionalCodes) {
      const providerId = providerMap.get(code)!;
      await prisma.providerService.upsert({
        where: { providerId_serviceId: { providerId, serviceId } },
        update: { isMandatory: false },
        create: { providerId, serviceId, isMandatory: false },
      });
    }

    // Preserve existing lastIndex across re-seeds so allocation state persists.
    await prisma.allocationCursor.upsert({
      where: { serviceId },
      update: { poolProviderCodes: [...svc.optionalCodes] },
      create: {
        serviceId,
        poolProviderCodes: [...svc.optionalCodes],
        lastIndex: -1,
      },
    });
  }

  return { services: SERVICES.length, providers: PROVIDERS.length };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const result = await seedDatabase(prisma);
    console.log(
      `Seeded ${result.services} services, ${result.providers} providers, rules, and allocation cursors.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].replace(/\\/g, "/").endsWith("prisma/seed.ts");

if (isDirectRun) {
  main().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
}
