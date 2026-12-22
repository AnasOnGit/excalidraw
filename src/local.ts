// What stays in this browser. Drawings go in localStorage, which can be written at the moment a tab closes;
// images go in IndexedDB, because localStorage only holds about 5 MB. Same split as excalidraw.com.
import { serializeAsJSON } from "@excalidraw/excalidraw";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

let opened: Promise<IDBDatabase> | undefined;
const store = async <T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("images", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("images");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opened = undefined; reject(req.error); };
  });
  const tx = (await opened).transaction("images", mode);
  const req = run(tx.objectStore("images"));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
};
export const putImage = (key: string, file: BinaryFileData) => store("readwrite", (s) => s.put(file, key));
export const getImage = (key: string): Promise<BinaryFileData | undefined> => store("readonly", (s) => s.get(key));
export const dropImage = (key: string) => store("readwrite", (s) => s.delete(key));

// The one drawing made without an account
export const LOCAL = "localDrawing";
export const readLocal = (): any[] => {
  try { return JSON.parse(localStorage[LOCAL] ?? "[]"); } catch { return []; }
};
export const localImages = async (elements: any[]) => {
  const ids = new Set(elements.filter((e) => e.type === "image" && e.fileId).map((e) => e.fileId));
  return (await Promise.all([...ids].map((id) => getImage("local:" + id)))).filter((f) => !!f);
};
// Deletes images no longer in the drawing. Run it when the drawing is opened: there is nothing to undo yet.
export const tidyLocal = async (elements: any[]) => {
  const used = new Set(elements.map((e) => "local:" + e.fileId));
  for (const key of await store("readonly", (s) => s.getAllKeys()))
    if (String(key).startsWith("local:") && !used.has(String(key))) await dropImage(String(key));
};
export const localAsFile = async () => {
  const elements = readLocal();
  const files = Object.fromEntries((await localImages(elements)).map((f) => [f.id, f]));
  return new File([serializeAsJSON(elements, JSON.parse(localStorage.localView ?? "{}"), files, "local")], "drawing.excalidraw");
};
export const removeLocal = async () => {
  const elements = readLocal();
  localStorage.removeItem(LOCAL);
  localStorage.removeItem("localView");
  for (const e of elements) if (e.fileId) await dropImage("local:" + e.fileId);
};
