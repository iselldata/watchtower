import { MongoClient } from "mongodb";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The monitor forgets everything between runs on Vercel, so its state is kept in MongoDB: one document in the collection "watchtower".
// Without MONGODB_URI it falls back to a file in the temp folder, which is fine to try it on a computer and NOT enough on Vercel (each
// run may start on a different server), so it says so in the logs.
const g = globalThis as { __watchtowerMongo?: Promise<MongoClient> };

export const store = {
  async load(): Promise<unknown> {
    const uri = process.env.MONGODB_URI;
    if (!uri) return fromFile();
    const doc = await (await collection(uri)).findOne({ _id: "state" as never });
    return (doc as { state?: unknown } | null)?.state;
  },
  async save(state: unknown): Promise<void> {
    const uri = process.env.MONGODB_URI;
    if (!uri) return toFile(state);
    await (await collection(uri)).updateOne({ _id: "state" as never }, { $set: { state, savedAt: new Date() } }, { upsert: true });
  },
};

async function collection(uri: string) {
  g.__watchtowerMongo ??= new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }).connect();
  return (await g.__watchtowerMongo).db(process.env.MONGODB_DB || "watchtower").collection("watchtower");
}

const file = () => join(tmpdir(), "watchtower-monitor-state.json");
function fromFile(): unknown {
  console.warn("[monitor] MONGODB_URI is not set: keeping the state in a temp file. That is not enough on Vercel.");
  return existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : undefined;
}
function toFile(state: unknown) {
  writeFileSync(file(), JSON.stringify(state));
}
