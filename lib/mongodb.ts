import { MongoClient, GridFSBucket, Db } from "mongodb";

const globalWithMongo = global as typeof globalThis & {
  _mongoClientPromise?: Promise<MongoClient>;
  _mongoUri?: string;
};

const mongoOptions = {
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 5000,
  maxPoolSize: 10,
  minPoolSize: 0,
  maxIdleTimeMS: 10000, // Close idle connections before NAT drops them
};

export function validateMongoConfig(env: NodeJS.ProcessEnv = process.env): {
  uri: string;
  dbName: string;
} {
  const uri = env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error(
      "CONFIGURATION_ERROR: MONGODB_URI is missing. Refusing silent GridFS mock fallback."
    );
  }
  const dbName = env.MONGODB_DATABASE?.trim() || "fluxa_storage";
  return { uri, dbName };
}

export function getConnectedClientPromise(
  env: NodeJS.ProcessEnv = process.env
): Promise<MongoClient> {
  const { uri } = validateMongoConfig(env);

  if (!globalWithMongo._mongoClientPromise || globalWithMongo._mongoUri !== uri) {
    const client = new MongoClient(uri, mongoOptions);
    globalWithMongo._mongoUri = uri;
    globalWithMongo._mongoClientPromise = client.connect().catch((err) => {
      // Clear cached rejected promise so subsequent requests can retry
      globalWithMongo._mongoClientPromise = undefined;
      globalWithMongo._mongoUri = undefined;
      throw err;
    });
  }

  return globalWithMongo._mongoClientPromise;
}

const clientPromise: Promise<MongoClient> = process.env.MONGODB_URI?.trim()
  ? getConnectedClientPromise()
  : Promise.reject(
      new Error("CONFIGURATION_ERROR: MONGODB_URI is missing. GridFS is unconfigured.")
    );
// Prevent an unhandled rejection crash at module load when Next evaluates build-time imports;
// callers awaiting getDb()/getGridFSBucket()/clientPromise still receive the explicit rejection.
clientPromise.catch(() => undefined);

export async function getDb(env: NodeJS.ProcessEnv = process.env): Promise<Db> {
  const { dbName } = validateMongoConfig(env);
  const client = await getConnectedClientPromise(env);
  return client.db(dbName);
}

export async function getGridFSBucket(
  env: NodeJS.ProcessEnv = process.env
): Promise<GridFSBucket> {
  const db = await getDb(env);
  return new GridFSBucket(db, {
    bucketName: "print_files",
  });
}

export default clientPromise;
