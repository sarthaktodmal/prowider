import { EventEmitter } from "node:events";
import { getCollections } from "./db";

export type DashboardEventPayload = {
  reason: string;
  version: number;
  at: string;
};

declare global {
  var __prowiderEmitter: EventEmitter | undefined;
}

function getEmitter(): EventEmitter {
  if (!globalThis.__prowiderEmitter) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(200);
    globalThis.__prowiderEmitter = emitter;
  }
  return globalThis.__prowiderEmitter;
}

export async function bumpEventVersion(): Promise<number> {
  const { appState } = await getCollections();
  const doc = await appState.findOneAndUpdate(
    { _id: 1 },
    { $inc: { eventVersion: 1 }, $set: { updatedAt: new Date() } },
    { upsert: true, returnDocument: "after" }
  );
  return doc?.eventVersion ?? 1;
}

export async function getEventVersion(): Promise<number> {
  const { appState } = await getCollections();
  const doc = await appState.findOne({ _id: 1 });
  return doc?.eventVersion ?? 0;
}

export function emitDashboardUpdate(reason: string, version: number): void {
  const payload: DashboardEventPayload = {
    reason,
    version,
    at: new Date().toISOString(),
  };
  getEmitter().emit("dashboard-update", payload);
}

export function subscribeDashboardUpdates(
  listener: (payload: DashboardEventPayload) => void
): () => void {
  const emitter = getEmitter();
  emitter.on("dashboard-update", listener);
  return () => {
    emitter.off("dashboard-update", listener);
  };
}
