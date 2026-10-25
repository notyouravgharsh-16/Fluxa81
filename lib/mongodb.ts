import { MongoClient, GridFSBucket, Db } from "mongodb";

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DATABASE || "fluxa_storage";

interface GlobalMongo {
  _mongoClientPromise?: Promise<MongoClient>;
}

const globalWithMongo = global as typeof globalThis & GlobalMongo;

const mongoOptions = {
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 5000,
  maxPoolSize: 10,
  minPoolSize: 0,
  maxIdleTimeMS: 10000, // Close idle connections before NAT drops them
};

function createMockClient(): MongoClient {
  return new Proxy({}, {
    get: (_, prop) => prop === 'db' ? () => new Proxy({}, {
      get: (__, p2) => p2 === 'collection' ? () => new Proxy({}, {
        get: () => async () => []
      }) : async () => []
    }) : async () => []
  }) as unknown as MongoClient;
}

function getConnectedClientPromise(): Promise<MongoClient> {
  if (!uri) {
    return Promise.resolve(createMockClient());
  }

  if (!globalWithMongo._mongoClientPromise) {
    const client = new MongoClient(uri, mongoOptions);
    globalWithMongo._mongoClientPromise = client.connect().catch((err) => {
      // Clear cached rejected promise so subsequent requests can retry
      globalWithMongo._mongoClientPromise = undefined;
      throw err;
    });
  }

  return globalWithMongo._mongoClientPromise;
}

const clientPromise: Promise<MongoClient> = uri
  ? getConnectedClientPromise()
  : Promise.resolve(createMockClient());

export async function getDb(): Promise<Db> {
  const client = await getConnectedClientPromise();
  return client.db(dbName);
}

export async function getGridFSBucket(): Promise<GridFSBucket> {
  const db = await getDb();
  if (!uri) {
    return new Proxy({}, { get: () => () => ({}) }) as any;
  }
  return new GridFSBucket(db, {
    bucketName: "print_files",
  });
}

export default clientPromise;

