/// <reference types="vite/client" />
import { useSyncExternalStore } from "react";
import { api } from "./api";
import { dropImage, getImage } from "./local";

const listen = (fn: () => void) => { addEventListener("online", fn); addEventListener("offline", fn); return () => { removeEventListener("online", fn); removeEventListener("offline", fn); }; };
export const useOnline = () => useSyncExternalStore(listen, () => navigator.onLine);

// Update what sw.js will answer for this address when there is no connection
export const remember = (url: string, data: unknown) =>
  caches.open("api").then((c) => c.put(new URL(url, location.href).href, new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } }))).catch(() => {});
export const recall = async (url: string): Promise<any> => (await caches.match(new URL(url, location.href).href, { ignoreVary: true }).catch(() => undefined))?.json();

export function startOffline() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const firstVisit = !navigator.serviceWorker.controller;
  // This page loaded before the service worker could see it, so ask again for what the app needs to start
  if (firstVisit) navigator.serviceWorker.addEventListener("controllerchange", () => { for (const u of ["/", "/api/me", "/api/boards", "/api/folders"]) fetch(u).catch(() => {}); }, { once: true });
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  // Store the files this version runs on, and drop those of older versions
  setTimeout(async () => {
    if (!navigator.onLine) return;
    const files = performance.getEntriesByType("resource").map((r) => r.name).filter((u) => u.startsWith(location.origin + "/assets/"));
    const app = await caches.open("app");
    const stored = (await app.keys()).map((r) => r.url);
    if (localStorage.appVersion !== import.meta.url) for (const u of stored) if (u.includes("/assets/") && !files.includes(u)) await app.delete(u, { ignoreVary: true });
    await app.addAll([...new Set(files)].filter((u) => !stored.includes(u)).concat("/"));
    localStorage.appVersion = import.meta.url;
  }, 3000);
}

// Edits are kept under this name until the server has stored them. An open board holds a lock of the same name.
export const draftName = (boardId?: string, shareToken?: string) => `draft:${boardId ?? shareToken}`;
export const boardPath = (id: string) => (id.length === 36 ? `/api/boards/${id}` : `/api/share/${id}`);

// Send edits left behind by boards that were closed offline
export async function sendDrafts() {
  if (!navigator.onLine || !navigator.locks) return;
  await new Promise((r) => setTimeout(r, 500)); // a board that was just left needs a moment to let go of its lock
  for (const name of Object.keys(localStorage).filter((k) => k.startsWith("draft:")))
    await navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
      const text = localStorage[name];
      if (!lock || !text) return; // open in some tab, which sends them itself
      const id = name.slice(6), elements: any[] = JSON.parse(text);
      try {
        const info = await api(boardPath(id));
        if (info.locked || info.edit === false) return; // they stay until this person can draw here again
      } catch (e: any) {
        if (e.status === 404 && id.length === 36) localStorage.removeItem(name); // the board was deleted
        throw e;
      }
      for (const { fileId } of elements) {
        const file = fileId && await getImage("draft:" + fileId);
        if (!file) continue;
        await api(`${boardPath(id)}/files/${encodeURIComponent(fileId)}`, { dataURL: file.dataURL }, "PUT");
        await dropImage("draft:" + fileId);
      }
      await push(id, elements);
      if (localStorage[name] === text) localStorage.removeItem(name);
    }).catch(() => {}); // still offline or not allowed: they stay for the next try
}

const push = (id: string, elements: any[]) => new Promise<void>((resolve, reject) => {
  const sock = new WebSocket(`${location.origin.replace("http", "ws")}/ws/${id.length === 36 ? "board" : "share"}/${id}`);
  const timer = setTimeout(() => sock.close(), 20_000);
  let sent = false;
  sock.onclose = () => { clearTimeout(timer); reject(new Error("closed")); };
  sock.onmessage = ({ data }) => {
    const { type } = JSON.parse(data);
    if (type === "elements" && !sent) {
      sent = true;
      sock.send(JSON.stringify({ type: "elements", elements }));
      sock.send('{"type":"save"}');
    } else if (type === "saved" && sent) { resolve(); sock.close(); }
    else if (type === "savefailed") sock.close();
  };
});
