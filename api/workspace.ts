import dns from "node:dns";
import { MongoClient } from "mongodb";

try {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
} catch {
  // Ignore if DNS servers cannot be overridden in restricted runtimes
}

const DB_NAME = process.env.MONGODB_DB || "Academic-City-Calender";

const globalForMongo = globalThis as unknown as {
  __mongoClientPromise?: Promise<MongoClient>;
};

function getMongoClient(): Promise<MongoClient> | null {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  if (!globalForMongo.__mongoClientPromise) {
    const client = new MongoClient(uri);
    globalForMongo.__mongoClientPromise = client.connect();
  }
  return globalForMongo.__mongoClientPromise;
}

const VALID_COLLECTIONS = new Set(["courses", "faculty", "rooms", "events", "settings"]);

export async function handleWorkspaceRequest(
  method: string,
  body?: unknown,
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const clientPromise = getMongoClient();
  if (!clientPromise) {
    return {
      status: 200,
      payload: {
        configured: false,
        message: "MONGODB_URI is not configured yet. Using browser localStorage.",
      },
    };
  }

  const client = await clientPromise;
  const db = client.db(DB_NAME);

  if (method === "GET") {
    const [courses, faculty, rooms, events, settingsDocs] = await Promise.all([
      db.collection("courses").find({}, { projection: { _id: 0 } }).toArray(),
      db.collection("faculty").find({}, { projection: { _id: 0 } }).toArray(),
      db.collection("rooms").find({}, { projection: { _id: 0 } }).toArray(),
      db.collection("events").find({}, { projection: { _id: 0 } }).toArray(),
      db.collection("settings").find({}, { projection: { _id: 0 } }).toArray(),
    ]);

    return {
      status: 200,
      payload: {
        configured: true,
        database: DB_NAME,
        courses,
        faculty,
        rooms,
        events,
        settings: settingsDocs[0] ?? null,
      },
    };
  }

  if (method === "PUT" || method === "POST") {
    const parsed = (body && typeof body === "object" ? body : {}) as {
      collection?: string;
      data?: unknown;
    };

    const collectionName = parsed.collection;
    if (!collectionName || !VALID_COLLECTIONS.has(collectionName)) {
      return {
        status: 400,
        payload: { error: "Invalid collection name." },
      };
    }

    const col = db.collection(collectionName);

    if (collectionName === "settings") {
      const doc = (parsed.data && typeof parsed.data === "object" ? parsed.data : {}) as Record<
        string,
        unknown
      >;
      await col.replaceOne({ _key: "workspace_settings" }, { _key: "workspace_settings", ...doc }, { upsert: true });
      return { status: 200, payload: { ok: true, collection: "settings" } };
    }

    const items = Array.isArray(parsed.data) ? parsed.data : [];
    await col.deleteMany({});
    if (items.length > 0) {
      await col.insertMany(
        items.map((item) => {
          const copy = { ...(item as Record<string, unknown>) };
          delete copy._id;
          return copy;
        }),
      );
    }

    return {
      status: 200,
      payload: { ok: true, collection: collectionName, count: items.length },
    };
  }

  return { status: 405, payload: { error: "Method not allowed" } };
}

export default async function handler(req: any, res: any) {
  try {
    const result = await handleWorkspaceRequest(req.method || "GET", req.body);
    res.status(result.status).json(result.payload);
  } catch (err) {
    console.error("MongoDB workspace API error:", err);
    res.status(500).json({
      configured: true,
      error: err instanceof Error ? err.message : "Database error",
    });
  }
}
