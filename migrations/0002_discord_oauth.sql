ALTER TABLE users ADD COLUMN discord_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_discord_sub_idx ON users(discord_sub);

CREATE TABLE IF NOT EXISTS oauth_states (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  return_url TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS oauth_states_expiry_idx ON oauth_states(expires_at);
