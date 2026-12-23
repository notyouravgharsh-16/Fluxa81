import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";

// --- Termux/Android Compatibility Layer ---
// Termux returns 'android' as the platform. Prisma doesn't ship precompiled C++
// query engines for Android's Bionic libc. To bypass this, we detect Termux
// and use Prisma's WebAssembly (WASM) query engine via the `pg` driver adapter.
const isTermux =
  (typeof process !== "undefined" && process.env.PREFIX?.includes("com.termux")) ||
  (typeof process !== "undefined" && !!process.env.TERMUX_VERSION) ||
  (typeof process !== "undefined" && process.platform === "android");

type GlobalPrisma = typeof globalThis & {
  __fluxaPrisma?: PrismaClient;
  __fluxaPgPool?: Pool;
};

const globalForPrisma = globalThis as GlobalPrisma;

export function validateDatabaseConfig(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "CONFIGURATION_ERROR: DATABASE_URL is missing. Refusing silent mock fallback for database operations."
    );
  }
  return url;
}

export function createPrismaClient(
  env: NodeJS.ProcessEnv = process.env,
  clientConstructor: new (options: any) => PrismaClient = PrismaClient
): PrismaClient {
  const connectionString = validateDatabaseConfig(env);

  const clientOptions: any = {
    log: env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  };

  if (isTermux) {
    console.warn("📱 [Termux] Android environment detected; using Prisma pg adapter.");
    globalForPrisma.__fluxaPgPool ??= new Pool({ connectionString });
    clientOptions.adapter = new PrismaPg(globalForPrisma.__fluxaPgPool);
  }

  return new clientConstructor(clientOptions);
}

function createFailClosedPrismaProxy(configError: Error): PrismaClient {
  const fail = () => {
    throw configError;
  };
  const asyncFail = async () => {
    throw configError;
  };
  const modelProxy = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop === "symbol" || prop === "then") return undefined;
        return asyncFail;
      },
    }
  );

  return new Proxy(
    {
      $transaction: asyncFail,
      $connect: asyncFail,
      $disconnect: async () => undefined,
      $queryRaw: asyncFail,
      $executeRaw: asyncFail,
    } as unknown as PrismaClient,
    {
      get: (target: any, prop: string | symbol) => {
        if (typeof prop === "symbol" || prop === "then") return undefined;
        if (prop in target) return target[prop as string];
        if (prop === "$validate") return fail;
        return modelProxy;
      },
    }
  );
}

let prisma: PrismaClient;

try {
  prisma = globalForPrisma.__fluxaPrisma ?? createPrismaClient();
  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.__fluxaPrisma = prisma;
  }
} catch (err: any) {
  const configError = err instanceof Error ? err : new Error(String(err));
  const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";
  const isProductionRuntime = process.env.NODE_ENV === "production" && !isBuildPhase;

  if (isProductionRuntime) {
    throw configError;
  }

  // Outside live production runtime (e.g. unit tests using dependency injection or Next build phase),
  // defer the error until any database operation is invoked—never silently mock DB data.
  prisma = createFailClosedPrismaProxy(configError);
}

export { prisma };
