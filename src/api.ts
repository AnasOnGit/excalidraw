export const api = async (path: string, body?: unknown, method = body ? "POST" : "GET"): Promise<any> => {
  const res = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new Error("You're offline. Connect to the internet and try again."); });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong"), { status: res.status });
  return data;
};

// A file picked on the boards page, loaded into the new board once it opens
export let pendingFile: File | null = null;
export const takePendingFile = () => { const f = pendingFile; pendingFile = null; return f; };
export const setPendingFile = (f: File | null) => { pendingFile = f; };

// The board on screen, for actions elsewhere that need its latest edits on the server first
export const openBoard = { save: async () => {} };

export type Me = { email: string; name: string };
