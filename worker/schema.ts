// ponytail: tables are created on first request; switch to `cf d1 migrations` once columns start changing.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS boards_owner ON boards(owner_id);
CREATE TABLE IF NOT EXISTS shares (token TEXT PRIMARY KEY, board_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS shares_board ON shares(board_id);
CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, board_id TEXT NOT NULL, parent TEXT, user_id TEXT, author TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS comments_board ON comments(board_id);
CREATE TABLE IF NOT EXISTS folders (owner_id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (owner_id, name));
CREATE TABLE IF NOT EXISTS libraries (user_id TEXT PRIMARY KEY, items TEXT NOT NULL);
`;

export async function setupSchema(db: D1Database) {
  await db.exec(SCHEMA.trim());
  // Added after the first release, so existing databases need them too
  for (const column of ["shares ADD COLUMN edit INTEGER NOT NULL DEFAULT 0", "users ADD COLUMN name TEXT NOT NULL DEFAULT ''", "boards ADD COLUMN folder TEXT NOT NULL DEFAULT ''",
    "boards ADD COLUMN updated INTEGER NOT NULL DEFAULT 0", "boards ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
    "boards ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0", // when it was moved to Trash
    "folders ADD COLUMN emoji TEXT NOT NULL DEFAULT ''"])
    await db.exec("ALTER TABLE " + column).catch((e) => {
      if (!/duplicate column/i.test(String(e))) throw e;
    });
  // Folders used to be only a name on their boards
  await db.exec("INSERT OR IGNORE INTO folders (owner_id, name) SELECT DISTINCT owner_id, folder FROM boards WHERE folder != '' AND deleted = 0");
}
