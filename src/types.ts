/**
 * Type definitions for the JARVIS Worker.
 */

export interface Env {
  /** Cloudflare Workers AI binding. */
  AI: Ai;

  /** Static frontend assets. */
  ASSETS: { fetch: (request: Request) => Promise<Response> };

  /** D1 database for accounts, sessions, and private chats. */
  DB: D1Database;

  /** OAuth client configuration. */
  GOOGLE_CLIENT_ID?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
