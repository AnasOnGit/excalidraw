// Tables are created on the first request, so a new installation needs no setup.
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
CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS members (workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (workspace_id, user_id));
CREATE INDEX IF NOT EXISTS members_user ON members(user_id);
CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, role TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS libraries (user_id TEXT PRIMARY KEY, items TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tries (ip TEXT NOT NULL, email TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tries_ip ON tries(ip, at);
CREATE INDEX IF NOT EXISTS tries_email ON tries(email, at);
CREATE INDEX IF NOT EXISTS tries_at ON tries(at);
`;

export async function setupSchema(db: D1Database) {
  await db.exec(SCHEMA.trim());
  // Added after the first release, so existing databases need them too
  for (const column of ["shares ADD COLUMN edit INTEGER NOT NULL DEFAULT 0", "users ADD COLUMN name TEXT NOT NULL DEFAULT ''", "users ADD COLUMN workspace TEXT NOT NULL DEFAULT ''" /* what they call their personal one */, "boards ADD COLUMN folder TEXT NOT NULL DEFAULT ''",
    "boards ADD COLUMN updated INTEGER NOT NULL DEFAULT 0", "boards ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
    "boards ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0", // when it was moved to Trash
    "folders ADD COLUMN emoji TEXT NOT NULL DEFAULT ''",
    // Where a board is listed: a user's id (their personal boards), a workspace's id (all its members), or
    // "<workspace>:<user>" (that member's private folders). folders.owner_id holds the same. boards.owner_id is who made it.
    "boards ADD COLUMN space TEXT NOT NULL DEFAULT ''", "comments ADD COLUMN level TEXT NOT NULL DEFAULT ''" /* the block drawing it is in, see src/level.ts */, "boards ADD COLUMN locked INTEGER NOT NULL DEFAULT 0"])
    await db.exec("ALTER TABLE " + column).catch((e) => {
      if (!/duplicate column/i.test(String(e))) throw e;
    });
  // Folders used to be only a name on their boards
  await db.exec("CREATE INDEX IF NOT EXISTS boards_space ON boards(space)");
  await db.exec("UPDATE boards SET space = owner_id WHERE space = ''"); // from before workspaces
  await db.exec("INSERT OR IGNORE INTO folders (owner_id, name) SELECT DISTINCT space, folder FROM boards WHERE folder != '' AND deleted = 0");
}
