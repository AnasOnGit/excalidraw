import { DurableObject, env, exports } from "cloudflare:workers";
import { setupSchema } from "./schema";

const db = () => (env as any).DB as D1Database;
const rooms = () => (exports as any).Room as DurableObjectNamespace<Room>;
const now = () => Date.now();
const DAY = 86_400_000;
const AUTOSAVE = 30_000; // how often a board being edited is written to storage; the free plan allows 100k writes a day
const KEEP_REMOVED = DAY; // how long an image stays stored after its last copy is deleted from the drawing, so undo still works
const KEEP_TRASH = 30 * DAY; // how long a deleted board can be restored; src/Trash.tsx shows the days left
const MAX_IMAGE = 8_000_000; // data URL characters; Excalidraw itself caps images at 4 MB
const MAX_LIBRARY = 1_900_000; // bytes; ponytail: one D1 row per user (2 MB limit), split per item if people hit it

// ---------- helpers ----------
// no-store: browsers otherwise keep a 410 for good, and a restored board would still seem to be in Trash
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
const err = (status: number, error: string) => json({ error }, status);
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const randomHex = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

async function pbkdf2(password: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  // 100k is the max iteration count Workers allows
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 100_000 }, key, 256);
  return hex(bits);
}
async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const a = new TextEncoder().encode(await pbkdf2(password, salt)), b = new TextEncoder().encode(hash);
  return a.length === b.length && (crypto.subtle as any).timingSafeEqual(a, b);
}

const cookie = (token: string, maxAge: number) =>
  `sid=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

const profile = (u: { email: string; name: string }) => ({ email: u.email, name: u.name || u.email.split("@")[0] });
const cleanName = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

async function startSession(userId: string, email: string, name: string) {
  const token = randomHex();
  await db().prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind(await sha256(token), userId, now() + 30 * DAY).run();
  return json(profile({ email, name }), 200, { "Set-Cookie": cookie(token, 30 * 86400) });
}

async function currentUser(req: Request) {
  const token = req.headers.get("Cookie")?.match(/(?:^|;\s*)sid=([0-9a-f]{64})/)?.[1];
  if (!token) return null;
  return db()
    .prepare("SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?")
    .bind(await sha256(token), now())
    .first<{ id: string; email: string; name: string }>();
}

async function readCreds(req: Request) {
  const body = (await req.json().catch(() => ({}))) as any;
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return { error: "Enter a valid email" };
  if (password.length < 8 || password.length > 200) return { error: "Password must be at least 8 characters" };
  return { email, password, name: cleanName(body.name, 40) };
}

// Forward a websocket to the board's room. Mode/expiry headers are always overwritten here, never taken from the client.
function toRoom(req: Request, boardId: string, mode: "edit" | "view", expires = 0, share = "") {
  const headers = new Headers(req.headers);
  headers.set("X-Board", boardId);
  headers.set("X-Mode", mode);
  headers.set("X-Expires", String(expires));
  headers.set("X-Share", share);
  return rooms().getByName(boardId).fetch(new Request(req.url, { headers }));
}

// Boards in Trash can't be opened by anyone until they are restored
const findBoard = (id: string) =>
  db().prepare("SELECT id, name, owner_id, folder, pinned FROM boards WHERE id = ? AND deleted = 0").bind(id)
    .first<{ id: string; name: string; owner_id: string; folder: string; pinned: number }>();

const EMOJI = /^(\p{Extended_Pictographic}|\p{Regional_Indicator}).{0,14}$/u;
const addFolder = (userId: string, name: string) => db().prepare("INSERT OR IGNORE INTO folders (owner_id, name) VALUES (?, ?)").bind(userId, name);

const findShare = (token: string) =>
  db().prepare("SELECT s.board_id, s.expires, s.edit FROM shares s JOIN boards b ON b.id = s.board_id WHERE s.token = ? AND s.expires > ? AND b.deleted = 0")
    .bind(token, now()).first<{ board_id: string; expires: number; edit: number }>();

// Callers must have checked that the requester can edit the board
async function saveImage(req: Request, boardId: string, fileId: string) {
  if (Number(req.headers.get("Content-Length")) > 4 * MAX_IMAGE) return err(413, "That image is too big to share"); // don't buffer absurd uploads
  const { dataURL } = (await req.json().catch(() => ({}))) as any;
  if (typeof dataURL !== "string" || !/^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/.test(dataURL)) return err(400, "Not an image");
  if (dataURL.length > MAX_IMAGE) return err(413, "That image is too big to share");
  await rooms().getByName(boardId).putFile(fileId, dataURL);
  return json({});
}

// Comments: a thread is a comment with a place on the board (parent is null) plus its replies.
// Everyone who can open the board reads them; everyone who can edit it writes them.
type Access = { boardId: string; edit: boolean; owner: boolean };
async function comments(req: Request, access: Access, user: { id: string; email: string; name: string } | null, id?: string) {
  const { boardId, edit, owner } = access;
  const changed = async () => { await rooms().getByName(boardId).commentsChanged(); return list(); };
  const list = async () => {
    const { results } = await db().prepare("SELECT id, parent, user_id, author, x, y, text, created, resolved FROM comments WHERE board_id = ? ORDER BY created").bind(boardId).all<any>();
    return json(results.map(({ user_id, ...c }) => ({ ...c, canDelete: owner || (!!user && user_id === user.id) })));
  };
  if (req.method === "GET" && !id) return list();
  if (!edit) return err(403, "This link can't comment");
  const body = (await req.json().catch(() => ({}))) as any;

  if (req.method === "POST" && !id) {
    const text = String(body.text ?? "").trim().slice(0, 2000);
    if (!text) return err(400, "Write a comment first");
    const parent = body.parent == null ? null : String(body.parent);
    const x = parent ? 0 : body.x, y = parent ? 0 : body.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return err(400, "Invalid position");
    if (parent && !(await db().prepare("SELECT 1 FROM comments WHERE id = ? AND board_id = ? AND parent IS NULL").bind(parent, boardId).first()))
      return err(404, "That comment was deleted");
    const author = user ? profile(user).name : cleanName(body.name, 40) || "Guest";
    const added = await db()
      .prepare("INSERT INTO comments (id, board_id, parent, user_id, author, x, y, text, created) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM comments WHERE board_id = ?) < 1000")
      .bind(crypto.randomUUID(), boardId, parent, user?.id ?? null, author, x, y, text, now(), boardId).run();
    return added.meta.changes ? changed() : err(409, "This board has 1,000 comments. Delete some first.");
  }
  if (req.method === "PATCH" && id) {
    const moved = body.x !== undefined || body.y !== undefined;
    if (moved && !(Number.isFinite(body.x) && Number.isFinite(body.y))) return err(400, "Invalid position");
    await db().prepare("UPDATE comments SET resolved = COALESCE(?, resolved), x = COALESCE(?, x), y = COALESCE(?, y) WHERE id = ? AND board_id = ? AND parent IS NULL")
      .bind(typeof body.resolved === "boolean" ? +body.resolved : null, moved ? body.x : null, moved ? body.y : null, id, boardId).run();
    return changed();
  }
  if (req.method === "DELETE" && id) {
    const c = await db().prepare("SELECT user_id FROM comments WHERE id = ? AND board_id = ?").bind(id, boardId).first<{ user_id: string | null }>();
    if (!c) return changed();
    if (!owner && !(user && c.user_id === user.id)) return err(403, "Only its author or the board's owner can delete this");
    await db().prepare("DELETE FROM comments WHERE board_id = ?2 AND (id = ?1 OR parent = ?1)").bind(id, boardId).run();
    return changed();
  }
  return err(404, "Not found");
}

let schemaReady: Promise<unknown> | undefined;

// ---------- routes ----------
export default {
  async fetch(req: Request) {
    const res = await route(req);
    // Refusing an upload without reading it can break the connection, so the sender never sees why. Read and discard it.
    if (req.body && !req.bodyUsed) await req.body.pipeTo(new WritableStream()).catch(() => {});
    return res;
  },
};

async function route(req: Request): Promise<Response> {
  await (schemaReady ??= setupSchema(db()).catch((e) => { schemaReady = undefined; throw e; }));
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;
  let m: RegExpMatchArray | null;

  // Guest websocket: anyone with a valid, unexpired share token, no account needed
  if ((m = path.match(/^\/ws\/share\/([0-9a-f]{64})$/))) {
    const share = await findShare(m[1]);
    if (!share) return err(404, "Link expired or not found");
    return toRoom(req, share.board_id, share.edit ? "edit" : "view", share.expires, m[1]);
  }

  const user = await currentUser(req);

  // Edit websocket: any signed-in user with the board link
  if ((m = path.match(/^\/ws\/board\/([\w-]{36})$/))) {
    if (req.headers.get("Origin") !== url.origin) return err(403, "Bad origin");
    if (!user) return err(401, "Sign in first");
    if (!(await findBoard(m[1]))) return err(404, "Board not found");
    return toRoom(req, m[1], "edit");
  }

  if (path === "/api/signup" && method === "POST") {
    const c = await readCreds(req);
    if ("error" in c) return err(400, c.error!);
    const salt = randomHex(16);
    const id = crypto.randomUUID();
    try {
      await db().prepare("INSERT INTO users (id, email, pw, created, name) VALUES (?, ?, ?, ?, ?)").bind(id, c.email, `${salt}:${await pbkdf2(c.password, salt)}`, now(), c.name).run();
    } catch {
      return err(409, "That email is already registered");
    }
    return startSession(id, c.email, c.name);
  }

  if (path === "/api/login" && method === "POST") {
    const c = await readCreds(req);
    if ("error" in c) return err(400, c.error!);
    const row = await db().prepare("SELECT id, pw, name FROM users WHERE email = ?").bind(c.email).first<any>();
    if (!row || !(await checkPassword(c.password, row.pw))) return err(401, "Wrong email or password");
    return startSession(row.id, c.email, row.name);
  }

  if (path === "/api/logout" && method === "POST") {
    const token = req.headers.get("Cookie")?.match(/(?:^|;\s*)sid=([0-9a-f]{64})/)?.[1];
    if (token) await db().prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    return json({}, 200, { "Set-Cookie": cookie("", 0) });
  }

  // Public: what a share link points at
  if ((m = path.match(/^\/api\/share\/([0-9a-f]{64})$/)) && method === "GET") {
    const s = await db()
      .prepare("SELECT b.name, s.expires, s.edit FROM shares s JOIN boards b ON b.id = s.board_id WHERE s.token = ? AND s.expires > ? AND b.deleted = 0")
      .bind(m[1], now())
      .first();
    return s ? json(s) : err(404, "This link has expired or doesn't exist");
  }

  // Public: images on a shared board
  if ((m = path.match(/^\/api\/share\/([0-9a-f]{64})\/files\/([\w-]{1,64})$/)) && (method === "GET" || method === "PUT")) {
    const s = await findShare(m[1]);
    if (method === "PUT") return s?.edit ? saveImage(req, s.board_id, m[2]) : err(403, "This link can't edit");
    const dataURL = s && (await rooms().getByName(s.board_id).getFile(m[2]));
    return dataURL ? json({ dataURL }) : err(404, "Image not found");
  }

  if ((m = path.match(/^\/api\/share\/([0-9a-f]{64})\/comments(?:\/([\w-]{36}))?$/))) {
    const s = await findShare(m[1]);
    if (!s) return err(404, "This link has expired or doesn't exist");
    return comments(req, { boardId: s.board_id, edit: !!s.edit, owner: false }, user, m[2]);
  }

  if (!path.startsWith("/api/")) return err(404, "Not found");
  if (!user) return err(401, "Sign in first");

  if (path === "/api/me" && method === "GET") return json(profile(user));

  if (path === "/api/me" && method === "PATCH") {
    const name = cleanName(((await req.json().catch(() => ({}))) as any).name, 40);
    if (!name) return err(400, "Enter a name");
    await db().prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, user.id).run();
    return json(profile({ ...user, name }));
  }

  if (path === "/api/library" && method === "GET") {
    const row = await db().prepare("SELECT items FROM libraries WHERE user_id = ?").bind(user.id).first<{ items: string }>();
    return json({ libraryItems: row ? JSON.parse(row.items) : [] });
  }

  if (path === "/api/library" && method === "PUT") {
    const body = (await req.json().catch(() => ({}))) as any;
    if (!Array.isArray(body.libraryItems)) return err(400, "Invalid library");
    const items = JSON.stringify(body.libraryItems);
    if (new TextEncoder().encode(items).length > MAX_LIBRARY) return err(413, "Your library is too big to save (2 MB max)");
    await db().prepare("INSERT INTO libraries VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET items = excluded.items").bind(user.id, items).run();
    return json({});
  }

  if ((m = path.match(/^\/api\/boards\/([\w-]{36})\/files\/([\w-]{1,64})$/)) && (method === "GET" || method === "PUT")) {
    if (!(await findBoard(m[1]))) return err(404, "Board not found");
    if (method === "PUT") return saveImage(req, m[1], m[2]);
    const dataURL = await rooms().getByName(m[1]).getFile(m[2]);
    return dataURL ? json({ dataURL }) : err(404, "Image not found");
  }

  if ((m = path.match(/^\/api\/boards\/([\w-]{36})\/comments(?:\/([\w-]{36}))?$/))) {
    const board = await findBoard(m[1]);
    if (!board) return err(404, "Board not found");
    return comments(req, { boardId: m[1], edit: true, owner: board.owner_id === user.id }, user, m[2]);
  }

  if (path === "/api/folders" && method === "GET") {
    const { results } = await db().prepare("SELECT name, emoji FROM folders WHERE owner_id = ?").bind(user.id).all();
    return json(results);
  }

  if (path === "/api/folders" && method === "POST") {
    const body = (await req.json().catch(() => ({}))) as any;
    const name = cleanName(body.name, 60), emoji = cleanName(body.emoji, 16);
    if (!name) return err(400, "Enter a name");
    if (emoji && !EMOJI.test(emoji)) return err(400, "Pick an emoji");
    await db().batch([
      addFolder(user.id, name),
      ...(emoji ? [db().prepare("UPDATE folders SET emoji = ? WHERE owner_id = ? AND name = ?").bind(emoji, user.id, name)] : []),
    ]);
    return json({ name, emoji });
  }

  // Renaming to a folder that exists merges the two. Renaming to "" removes the folder and keeps its boards.
  if (path === "/api/folders" && method === "PATCH") {
    const body = (await req.json().catch(() => ({}))) as any;
    const from = cleanName(body.from, 60);
    if (!from) return err(400, "Pick a folder");
    const to = cleanName(body.to, 60);
    const emoji = body.emoji === undefined ? undefined : cleanName(body.emoji, 16);
    if (emoji && !EMOJI.test(emoji)) return err(400, "Pick an emoji");
    const setEmoji = db().prepare("UPDATE folders SET emoji = ? WHERE owner_id = ? AND name = ?");
    await db().batch([
      ...(to ? [addFolder(user.id, to)] : []),
      ...(to && to !== from ? [db().prepare("UPDATE folders SET emoji = COALESCE((SELECT emoji FROM folders WHERE owner_id = ?1 AND name = ?2), '') WHERE owner_id = ?1 AND name = ?3 AND emoji = ''").bind(user.id, from, to)] : []),
      ...(to && emoji !== undefined ? [setEmoji.bind(emoji, user.id, to)] : []),
      ...(to === from ? [] : [
        db().prepare("UPDATE boards SET folder = ? WHERE owner_id = ? AND folder = ?").bind(to, user.id, from),
        db().prepare("DELETE FROM folders WHERE owner_id = ? AND name = ?").bind(user.id, from),
      ]),
    ]);
    return json({});
  }

  if (path === "/api/boards" && method === "GET") {
    const { results } = await db().prepare("SELECT id, name, created, folder, pinned, MAX(updated, created) AS updated, EXISTS (SELECT 1 FROM shares WHERE board_id = boards.id AND expires > ?) AS shared FROM boards WHERE owner_id = ? AND deleted = 0 ORDER BY created DESC").bind(now(), user.id).all();
    return json(results);
  }

  if (path === "/api/boards" && method === "POST") {
    const body = (await req.json().catch(() => ({}))) as any;
    const name = cleanName(body.name, 100) || "Untitled";
    const id = crypto.randomUUID();
    const folder = cleanName(body.folder, 60);
    await db().batch([
      db().prepare("INSERT INTO boards (id, owner_id, name, created, folder) VALUES (?, ?, ?, ?, ?)").bind(id, user.id, name, now(), folder),
      ...(folder ? [addFolder(user.id, folder)] : []),
    ]);
    return json({ id, name });
  }

  if ((m = path.match(/^\/api\/boards\/([\w-]{36})$/))) {
    const board = await findBoard(m[1]);
    if (!board) return await db().prepare("SELECT 1 FROM boards WHERE id = ?").bind(m[1]).first() ? err(410, "This board is in Trash") : err(404, "Board not found");
    if (method === "GET") return json({ id: board.id, name: board.name, owner: board.owner_id === user.id });
    if (method === "PATCH") {
      if (board.owner_id !== user.id) return err(403, "Only the owner can change this board");
      const body = (await req.json().catch(() => ({}))) as any;
      const name = body.name === undefined ? board.name : cleanName(body.name, 100);
      const folder = body.folder === undefined ? board.folder : cleanName(body.folder, 60);
      const pinned = body.pinned === undefined ? board.pinned : +!!body.pinned;
      if (!name) return err(400, "Enter a name");
      await db().batch([
        db().prepare("UPDATE boards SET name = ?, folder = ?, pinned = ? WHERE id = ?").bind(name, folder, pinned, board.id),
        ...(folder && folder !== board.folder ? [addFolder(user.id, folder)] : []),
      ]);
      return json({ id: board.id, name, folder });
    }
    if (method === "DELETE") {
      if (board.owner_id !== user.id) return err(403, "Only the owner can delete this board");
      const at = now();
      await rooms().getByName(board.id).toTrash(board.id, at + KEEP_TRASH); // first, so a board in Trash always has an end date
      await db().prepare("UPDATE boards SET deleted = ?, pinned = 0 WHERE id = ?").bind(at, board.id).run();
      return json({});
    }
  }

  if ((m = path.match(/^\/api\/boards\/([\w-]{36})\/duplicate$/)) && method === "POST") {
    const board = await findBoard(m[1]);
    if (!board) return err(404, "Board not found");
    if (board.owner_id !== user.id) return err(403, "Only the owner can duplicate this board");
    const id = crypto.randomUUID(), name = board.name.slice(0, 95) + " copy";
    const copy = rooms().getByName(id);
    try { await copy.copyFrom(board.id); } catch (e) {
      console.error("duplicate failed", e);
      await copy.wipe();
      return err(500, "The board couldn't be duplicated. Try again.");
    }
    await db().prepare("INSERT INTO boards (id, owner_id, name, created, folder) VALUES (?, ?, ?, ?, ?)").bind(id, user.id, name, now(), board.folder).run();
    return json({ id, name });
  }

  // Trash: list it, restore a board, or delete one board or everything for good
  if ((m = path.match(/^\/api\/trash(?:\/([\w-]{36}))?$/))) {
    if (method === "GET" && !m[1]) {
      const { results } = await db().prepare("SELECT id, name, folder, deleted FROM boards WHERE owner_id = ? AND deleted > 0 ORDER BY deleted DESC").bind(user.id).all();
      return json(results);
    }
    const { results } = await db().prepare("SELECT id, folder FROM boards WHERE owner_id = ? AND deleted > 0 AND (?2 IS NULL OR id = ?2)").bind(user.id, m[1] ?? null).all<{ id: string; folder: string }>();
    if (m[1] && !results.length) return err(404, "That board isn't in Trash any more");
    if (method === "POST" && m[1]) {
      await db().batch([
        db().prepare("UPDATE boards SET deleted = 0 WHERE id = ?").bind(m[1]),
        ...(results[0].folder ? [addFolder(user.id, results[0].folder)] : []),
      ]);
      await rooms().getByName(m[1]).fromTrash();
      return json({});
    }
    if (method === "DELETE") {
      for (const b of results) await rooms().getByName(b.id).purge(b.id);
      return json({});
    }
  }

  if ((m = path.match(/^\/api\/boards\/([\w-]{36})\/share$/)) && method === "POST") {
    if (!(await findBoard(m[1]))) return err(404, "Board not found");
    const body = (await req.json().catch(() => ({}))) as any;
    const hours = Number(body.hours);
    if (!(hours > 0 && hours <= 24 * 365)) return err(400, "Pick a duration up to one year");
    const token = randomHex();
    const expires = now() + hours * 3_600_000;
    await db().prepare("INSERT INTO shares (token, board_id, expires, edit) VALUES (?, ?, ?, ?)").bind(token, m[1], expires, body.edit === true ? 1 : 0).run();
    return json({ token, expires });
  }

  // The drawing itself, for previews
  if ((m = path.match(/^\/api\/boards\/([\w-]{36})\/scene$/)) && method === "GET") {
    if (!(await db().prepare("SELECT 1 FROM boards WHERE id = ? AND (deleted = 0 OR owner_id = ?)").bind(m[1], user.id).first())) return err(404, "Board not found");
    return new Response(await rooms().getByName(m[1]).scene(), { headers: { "Content-Type": "application/json" } });
  }

  // Active share links: the owner can see them, change when they end and cancel them
  if ((m = path.match(/^\/api\/boards\/([\w-]{36})\/shares(?:\/([0-9a-f]{64}))?$/))) {
    const [, boardId, token] = m;
    if (!(await db().prepare("SELECT 1 FROM boards WHERE id = ? AND owner_id = ? AND deleted = 0").bind(boardId, user.id).first()))
      return err(403, "Only the owner can manage share links");
    if (method === "GET" && !token) {
      const { results } = await db().prepare("SELECT token, expires, edit FROM shares WHERE board_id = ? AND expires > ? ORDER BY expires").bind(boardId, now()).all();
      return json(results);
    }
    if (method === "PATCH" && token) {
      const { expires } = (await req.json().catch(() => ({}))) as any;
      if (!Number.isInteger(expires) || expires <= now()) return err(400, "Pick a time in the future");
      if (expires > now() + 365 * DAY) return err(400, "Pick a time within one year");
      const { meta } = await db().prepare("UPDATE shares SET expires = ? WHERE token = ? AND board_id = ? AND expires > ?").bind(expires, token, boardId, now()).run();
      if (!meta.changes) return err(404, "That link has already ended. Create a new one.");
      await rooms().getByName(boardId).setExpiry(token, expires);
      return json({ expires });
    }
    if (method === "DELETE" && token) {
      await db().prepare("DELETE FROM shares WHERE token = ? AND board_id = ?").bind(token, boardId).run();
      await rooms().getByName(boardId).kick(token);
      return json({});
    }
  }

  return err(404, "Not found");
}

// ---------- one Durable Object per board: holds the scene, relays edits and cursors ----------
type El = { id: string; version: number; versionNonce: number; isDeleted?: boolean; fileId?: string | null };
type Conn = { id: string; board: string; view: boolean; expires: number; share: string; ended?: boolean };

const isEl = (e: any): e is El =>
  e && typeof e.id === "string" && typeof e.version === "number" && typeof e.versionNonce === "number";

export class Room extends DurableObject {
  els = new Map<string, El>();
  boot = crypto.randomUUID(); // changes when the room restarts and loses its unsaved edits; connections survive that
  board = ""; // its id in the database, known once someone has connected
  unsaved = new Set<string>(); // element ids changed since the last save
  removed = new Map<string, number>(); // image id -> when it left the drawing, or 0 once its file is deleted
  timer?: ReturnType<typeof setTimeout>; // a pending timer also keeps the room in memory until it has saved

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      for (const el of (await ctx.storage.list<El>({ prefix: "e:" })).values()) this.els.set(el.id, el);
      this.removed = (await ctx.storage.get<Map<string, number>>("removed")) ?? this.removed;
      await this.trackImages(); // boards from before this existed
    });
  }

  async fetch(req: Request) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const conn: Conn = { id: crypto.randomUUID(), board: req.headers.get("X-Board") ?? "", view: req.headers.get("X-Mode") !== "edit", expires: Number(req.headers.get("X-Expires")) || 0, share: req.headers.get("X-Share") ?? "" };
    server.serializeAttachment(conn);
    this.sendScene(server);
    this.countPeople();
    return new Response(null, { status: 101, webSocket: client });
  }

  // Someone drawing alone keeps their edits in the browser until they save; with others here, edits are relayed live
  countPeople(leaving: WebSocket | null = null) {
    const n = this.ctx.getWebSockets().filter((s) => s !== leaving && !(s.deserializeAttachment() as Conn).ended).length;
    this.broadcast(leaving, { type: "people", n });
  }

  sendScene(ws: WebSocket) {
    ws.send(JSON.stringify({ type: "elements", elements: [...this.els.values()], full: true, boot: this.boot, saved: !this.unsaved.size }));
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const conn: Conn = ws.deserializeAttachment();
    this.board = conn.board; // the room may have slept since they connected
    if (conn.view || conn.ended) return; // viewers can't edit or show cursors
    if (conn.expires && conn.expires < now()) return this.end(ws, 4001, "This link has expired.");
    let msg: any;
    try { msg = JSON.parse(raw as string); } catch { return; }

    if (msg.type === "elements" && Array.isArray(msg.elements)) {
      const accepted = msg.elements.filter((e: unknown) => {
        if (!isEl(e)) return false;
        const cur = this.els.get(e.id);
        return !cur || e.version > cur.version || (e.version === cur.version && e.versionNonce < cur.versionNonce);
      }) as El[];
      if (!accepted.length) {
        if (!this.unsaved.size) ws.send(JSON.stringify({ type: "saved", boot: this.boot }));
        return;
      }
      for (const e of accepted) { this.els.set(e.id, e); this.unsaved.add(e.id); }
      this.timer ??= setTimeout(() => this.save(), AUTOSAVE);
      this.broadcast(ws, { type: "elements", elements: accepted });
    } else if (msg.type === "scene") {
      this.sendScene(ws);
    } else if (msg.type === "save") {
      await this.save();
    } else if (msg.type === "pointer") {
      this.broadcast(ws, { type: "pointer", id: conn.id, pointer: msg.pointer, button: msg.button, username: String(msg.username).slice(0, 60) });
    }
  }

  async webSocketClose(ws: WebSocket) {
    const conn: Conn = ws.deserializeAttachment();
    this.board = conn.board;
    this.broadcast(ws, { type: "leave", id: conn.id });
    this.countPeople(ws);
    if (this.unsaved.size) await this.save();
  }

  // Edits are relayed live but written in batches: every AUTOSAVE, when someone leaves, or when someone clicks Save.
  // If the room restarts before that, editors see a new boot id, fetch the scene again and send back what it lost.
  async save() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const ids = [...this.unsaved];
    this.unsaved.clear();
    try {
      for (let i = 0; i < ids.length; i += 128) // storage.put takes max 128 keys per call
        await this.ctx.storage.put(Object.fromEntries(ids.slice(i, i + 128).map((id) => ["e:" + id, this.els.get(id)])));
      await this.trackImages();
      if (!this.unsaved.size) this.broadcast(null, { type: "saved", boot: this.boot });
      if (ids.length && this.board) // only shown in lists, so failing to note it isn't a failed save
        await db().prepare("UPDATE boards SET updated = ? WHERE id = ?").bind(now(), this.board).run().catch((e) => console.error("edit time not saved", e));
    } catch (e) {
      console.error("save failed", e);
      for (const id of ids) if (this.els.has(id)) this.unsaved.add(id);
      this.timer ??= setTimeout(() => this.save(), AUTOSAVE);
      this.broadcast(null, { type: "savefailed" });
    }
  }

  scene() {
    return JSON.stringify([...this.els.values()].filter((e: any) => !e.isDeleted));
  }

  // Note which images are no longer in the drawing, and wake up when the first of them has been gone long enough
  async trackImages() {
    const used = new Set<string>(), unused = new Set<string>();
    for (const e of this.els.values()) if (typeof e.fileId === "string") (e.isDeleted ? unused : used).add(e.fileId);
    let changed = false;
    for (const id of used) if (this.removed.delete(id)) changed = true;
    for (const id of unused) if (!used.has(id) && !this.removed.has(id)) { this.removed.set(id, now()); changed = true; }
    if (!changed) return;
    await this.ctx.storage.put("removed", this.removed);
    await this.scheduleCleanup();
  }

  async scheduleCleanup() {
    const waiting = [...this.removed.values()].filter(Boolean).map((at) => at + KEEP_REMOVED);
    const trash = await this.ctx.storage.get<{ until: number }>("trash");
    if (trash) waiting.push(trash.until);
    if (waiting.length) await this.ctx.storage.setAlarm(Math.min(...waiting));
  }

  async alarm() {
    const trash = await this.ctx.storage.get<{ id: string; until: number }>("trash");
    if (trash && trash.until <= now()) return this.purge(trash.id);
    await this.trackImages(); // an undo that isn't saved yet counts too
    for (const [id, at] of this.removed) {
      if (!at || at + KEEP_REMOVED > now()) continue;
      this.removed.set(id, 0); // from here on, an upload of this image starts a new wait
      await this.ctx.storage.delete([...(await this.ctx.storage.list({ prefix: `f:${id}:` })).keys()]);
    }
    await this.ctx.storage.put("removed", this.removed);
    await this.scheduleCleanup();
  }

  // Images never change once stored. Split up because a stored value can be 2 MB at most.
  async putFile(id: string, dataURL: string) {
    if (this.removed.delete(id)) await this.trackImages(); // coming back by undo: restart the wait until the drawing says so
    if (await this.ctx.storage.get(`f:${id}:0`)) return;
    const chunks: Record<string, string> = {};
    for (let i = 0; i * 1_000_000 < dataURL.length; i++) chunks[`f:${id}:${i}`] = dataURL.slice(i * 1_000_000, (i + 1) * 1_000_000);
    await this.ctx.storage.put(chunks);
    this.broadcast(null, { type: "file", id });
  }

  async getFile(id: string) {
    return [...(await this.ctx.storage.list<string>({ prefix: `f:${id}:` })).values()].join("");
  }

  commentsChanged() {
    this.broadcast(null, { type: "comments" });
  }

  // People already connected through the link follow its new end
  setExpiry(share: string, expires: number) {
    for (const s of this.ctx.getWebSockets()) {
      const c: Conn = s.deserializeAttachment();
      if (c.share !== share || c.ended) continue;
      s.serializeAttachment({ ...c, expires });
      try { s.send(JSON.stringify({ type: "expires", expires })); } catch {}
    }
  }

  // Called when a share link is cancelled
  async kick(share: string) {
    for (const s of this.ctx.getWebSockets())
      if ((s.deserializeAttachment() as Conn).share === share) this.end(s, 4003, "This link was cancelled.");
  }

  // Closing can take several seconds to reach the browser, so block the connection and tell it first
  end(s: WebSocket, code: number, reason: string) {
    s.serializeAttachment({ ...s.deserializeAttachment(), ended: true });
    try {
      s.send(JSON.stringify({ type: "ended", reason }));
      s.close(code, reason);
    } catch {}
  }

  // The drawing stays until it is restored or its time is up
  async toTrash(id: string, until: number) {
    if (this.unsaved.size) await this.save();
    await this.ctx.storage.put("trash", { id, until });
    await this.scheduleCleanup();
    for (const s of this.ctx.getWebSockets()) this.end(s, 4004, "This board was moved to Trash.");
  }

  async fromTrash() {
    await this.ctx.storage.delete("trash");
  }

  // Delete for good, unless it was restored in the meantime
  async purge(id: string) {
    const { meta } = await db().prepare("DELETE FROM boards WHERE id = ? AND deleted > 0").bind(id).run();
    if (!meta.changes && (await db().prepare("SELECT 1 FROM boards WHERE id = ?").bind(id).first())) return this.fromTrash();
    await db().batch([
      db().prepare("DELETE FROM shares WHERE board_id = ?").bind(id),
      db().prepare("DELETE FROM comments WHERE board_id = ?").bind(id),
    ]);
    await this.wipe();
  }

  // Fill this new room with another board's drawing and images
  async copyFrom(id: string) {
    const from = rooms().getByName(id);
    const els: El[] = JSON.parse(await from.scene());
    for (const file of new Set(els.map((e) => e.fileId).filter(Boolean) as string[])) {
      const dataURL = await from.getFile(file);
      if (dataURL) await this.putFile(file, dataURL);
    }
    for (const e of els) { this.els.set(e.id, e); this.unsaved.add(e.id); }
    await this.save();
    if (this.unsaved.size) throw new Error("not stored");
  }

  async wipe() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.unsaved.clear();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.removed.clear();
    this.els.clear();
    for (const s of this.ctx.getWebSockets()) this.end(s, 4004, "This board was deleted.");
  }

  broadcast(from: WebSocket | null, msg: object) {
    const data = JSON.stringify(msg);
    for (const s of this.ctx.getWebSockets()) {
      if (s === from) continue;
      const c: Conn = s.deserializeAttachment();
      // ponytail: expired guests are kicked on the next edit, not on a timer; add an alarm if that matters
      if (c.ended) continue;
      if (c.expires && c.expires < now()) { this.end(s, 4001, "This link has expired."); continue; }
      try { s.send(data); } catch {}
    }
  }
}
