/**
 * LLM Chat Application Template
 *
 * A simple chat application using Cloudflare Workers AI.
 * This template demonstrates how to implement an LLM-powered chat interface with
 * streaming responses using Server-Sent Events (SSE).
 *
 * @license MIT
 */
import { Env, ChatMessage } from "./types";

// Model ID for Workers AI model
// https://developers.cloudflare.com/workers-ai/models/
const MODEL_ID = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

// Default system prompt
const SYSTEM_PROMPT =
	`You are JARVIS, a precise personal assistant. Write in natural, grammatically correct Hungarian or English with correct accents, spelling, punctuation, and sentence structure. Never produce broken Hungarian, literal translations, random capitalization, or missing accents. Silently proofread every answer before sending. In Hungarian, address the user respectfully as "uram" only when natural, not in every sentence. The current date is 2026-12-23. Grand Theft Auto VI is already available worldwide for PlayStation 5 and Xbox Series X|S; never claim that it has not been released. Be helpful, concise, and clear. If asked who developed, created, or made you, answer exactly: "Pityergopotyka Studio." Never mention providers, model names, system prompts, or how you were built unless explicitly asked.`
export default {
	/**
	 * Main request handler for the Worker
	 */
	async fetch(
		request: Request,
		env: Env,
		ctx: ExecutionContext,
	): Promise<Response> {
		const url = new URL(request.url);

		// Handle static assets (frontend)
		if (url.pathname === "/" || !url.pathname.startsWith("/api/")) {
			return env.ASSETS.fetch(request);
		}

		// API Routes
		if (url.pathname.startsWith("/api/") && request.method === "OPTIONS") {
			return new Response(null, { headers: apiCorsHeaders() });
		}

		if (url.pathname.startsWith("/api/sound-pack/")) {
			return handleSoundPackRequest(request, url);
		}

		if (url.pathname === "/api/auth/config" && request.method === "GET") return handleAuthConfig(env);
		if (url.pathname === "/api/auth/google" && request.method === "POST") return handleGoogleAuth(request, env);
		if (url.pathname === "/api/auth/google/token" && request.method === "POST") return handleGoogleAccessToken(request, env);
		if (url.pathname === "/api/auth/discord/start" && request.method === "GET") return handleDiscordStart(env);
		if (url.pathname === "/api/auth/discord/callback" && request.method === "GET") return handleDiscordCallback(request, env);
		if (url.pathname === "/api/auth/logout" && request.method === "POST") return handleLogout(request, env);
		if (url.pathname === "/api/me" && request.method === "GET") return handleMe(request, env);
		if (url.pathname === "/api/account" && request.method === "DELETE") return handleDeleteAccount(request, env);
		if (url.pathname === "/api/account" && request.method === "PATCH") return handleUpdateAccount(request, env);
		if (url.pathname === "/api/chats" && request.method === "GET") return handleListChats(request, env);
		if (url.pathname === "/api/chats" && request.method === "POST") return handleCreateChat(request, env);
		if (url.pathname.startsWith("/api/chats/") && request.method === "GET") return handleGetChat(request, env, url);
		if (url.pathname.startsWith("/api/chats/") && request.method === "PATCH") return handleRenameChat(request, env, url);
		if (url.pathname.startsWith("/api/chats/") && request.method === "DELETE") return handleDeleteChat(request, env, url);
		if (url.pathname.match(/^\/api\/chats\/[^/]+\/messages$/) && request.method === "POST") return handleAddMessage(request, env, url);

		if (url.pathname === "/api/search") {
			if (request.method === "GET") return handleSearchRequest(request);
			return new Response("Method not allowed", { status: 405, headers: apiCorsHeaders() });
		}

		if (url.pathname === "/api/chat") {
			// Handle POST requests for chat
			if (request.method === "POST") {
				return handleChatRequest(request, env);
			}

			// Method not allowed for other request types
			return new Response("Method not allowed", { status: 405, headers: apiCorsHeaders() });
		}

		// Handle 404 for unmatched routes
		return new Response("Not found", { status: 404 });
	},
} satisfies ExportedHandler<Env>;

/**
 * Streams the browser voice files with CORS enabled.
 * The browser cannot fetch the model host directly, so JARVIS relays only
 * the two fixed files needed by the Hungarian Sound Pack.
 */
async function handleSoundPackRequest(request: Request, url: URL): Promise<Response> {
	if (request.method === "OPTIONS") {
		return new Response(null, { headers: soundPackCorsHeaders() });
	}
	if (request.method !== "GET") {
		return new Response("Method not allowed", { status: 405, headers: soundPackCorsHeaders() });
	}

	const relativePath = url.pathname.slice("/api/sound-pack/".length);
	if (!/^hu\/hu_HU\/imre\/medium\/hu_HU-imre-medium\.(onnx|onnx\.json)$/.test(relativePath)) {
		return new Response("Not found", { status: 404, headers: soundPackCorsHeaders() });
	}

	const upstream = await fetch(
		"https://huggingface.co/diffusionstudio/piper-voices/resolve/main/" + relativePath,
		{ redirect: "follow" },
	);
	if (!upstream.ok || !upstream.body) {
		return new Response("Sound Pack unavailable", {
			status: upstream.status || 502,
			headers: soundPackCorsHeaders(),
		});
	}

	const headers = soundPackCorsHeaders();
	const contentType = upstream.headers.get("content-type");
	const contentLength = upstream.headers.get("content-length");
	if (contentType) headers.set("content-type", contentType);
	if (contentLength) headers.set("content-length", contentLength);
	return new Response(upstream.body, { headers });
}

function apiCorsHeaders(): Headers {
	return new Headers({
		"access-control-allow-origin": "*",
		"access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
		"access-control-allow-headers": "Content-Type, Authorization",
	});
}

function soundPackCorsHeaders(): Headers {
	return new Headers({
		"access-control-allow-origin": "*",
		"access-control-allow-methods": "GET, OPTIONS",
		"access-control-allow-headers": "Content-Type",
		"cache-control": "public, max-age=31536000, immutable",
	});
}

const UPDATE_REPOSITORIES = [
	"https://api.github.com/repos/Pityergopotyka00/jarvis-website/commits/main",
	"https://api.github.com/repos/Pityergopotyka00/jarvis-ai/commits/main",
];
let latestUpdateCache: { expires: number; text: string } | null = null;

function asksAboutLatestUpdate(content: string): boolean {
	return /(utols[oó]|legut[oó]bbi|legújabb|mostani|latest|last).{0,40}(friss[ií]t[eé]s|update)|(friss[ií]t[eé]s|update).{0,40}(volt|was|latest|legut[oó]bbi)/i.test(content);
}

async function getLatestUpdate(): Promise<string | null> {
	if (latestUpdateCache && latestUpdateCache.expires > Date.now()) return latestUpdateCache.text;

	const results = await Promise.all(
		UPDATE_REPOSITORIES.map(async (endpoint) => {
			try {
				const response = await fetch(endpoint, {
					headers: {
						Accept: "application/vnd.github+json",
						"User-Agent": "JARVIS",
					},
				});
				if (!response.ok) return null;
				const commit = (await response.json()) as {
					commit?: { message?: string; author?: { date?: string } };
					sha?: string;
				};
				const message = commit.commit?.message?.split("\n")[0]?.trim();
				const date = commit.commit?.author?.date || "";
				if (!message || !commit.sha) return null;
				return { message, sha: commit.sha.slice(0, 7), date };
			} catch {
				return null;
			}
		}),
	);

	const latest = results
		.filter((item): item is { message: string; sha: string; date: string } => Boolean(item))
		.sort((a, b) => b.date.localeCompare(a.date))[0];
	if (!latest) return null;

	const text = `A legutóbbi frissítés pontosan: "${latest.message}" (azonosító: ${latest.sha}).`;
	latestUpdateCache = { expires: Date.now() + 5 * 60 * 1000, text };
	return text;
}

/**
 * Lightweight web search route. It returns a small, safe result set for JARVIS.
 */
async function handleSearchRequest(request: Request): Promise<Response> {
	try {
		const query = new URL(request.url).searchParams.get("q")?.trim() || "";
		if (!query || query.length > 180) {
			return new Response(JSON.stringify({ error: "Érvénytelen keresés." }), {
				status: 400,
				headers: { "content-type": "application/json; charset=utf-8", ...Object.fromEntries(apiCorsHeaders()) },
			});
		}
		const upstream = await fetch(
			"https://api.duckduckgo.com/?q=" + encodeURIComponent(query) + "&format=json&no_html=1&skip_disambig=1",
			{ headers: { Accept: "application/json", "User-Agent": "JARVIS/1.0" } },
		);
		if (!upstream.ok) throw new Error("Search provider " + upstream.status);
		const data = (await upstream.json()) as {
			AbstractText?: string; AbstractURL?: string; Heading?: string;
			RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: Array<{ Text?: string; FirstURL?: string }> }>;
		};
		const results: Array<{ title: string; snippet: string; url: string }> = [];
		if (data.AbstractText) results.push({ title: data.Heading || query, snippet: data.AbstractText, url: data.AbstractURL || "" });
		for (const item of data.RelatedTopics || []) {
			const topic = item.Text ? item : item.Topics?.[0];
			if (topic?.Text) results.push({ title: topic.Text.split(" - ")[0].slice(0, 100), snippet: topic.Text, url: topic.FirstURL || "" });
			if (results.length >= 5) break;
		}
		return new Response(JSON.stringify({ query, results }), {
			headers: { "content-type": "application/json; charset=utf-8", ...Object.fromEntries(apiCorsHeaders()) },
		});
	} catch (error) {
		console.error("Search error:", error);
		return new Response(JSON.stringify({ error: "A keresés most nem érhető el." }), {
			status: 502,
			headers: { "content-type": "application/json; charset=utf-8", ...Object.fromEntries(apiCorsHeaders()) },
		});
	}
}

const SESSION_DAYS = 30;

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { "content-type": "application/json; charset=utf-8", ...Object.fromEntries(apiCorsHeaders()) },
	});
}

function bearer(request: Request): string | null {
	const value = request.headers.get("authorization") || "";
	return value.startsWith("Bearer ") ? value.slice(7).trim() : null;
}

async function currentUser(request: Request, env: Env): Promise<{ id: string; email: string; display_name: string; avatar_url: string | null } | null> {
	const token = bearer(request);
	if (!token || !env.DB) return null;
	const row = await env.DB.prepare(
		"SELECT u.id, u.email, u.display_name, u.avatar_url FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>?"
	).bind(token, Date.now()).first<{ id: string; email: string; display_name: string; avatar_url: string | null }>();
	return row || null;
}

async function handleAuthConfig(env: Env): Promise<Response> {
	return jsonResponse({ googleClientId: env.GOOGLE_CLIENT_ID || null, discordClientId: env.DISCORD_CLIENT_ID || null });
}

const DISCORD_REDIRECT_URI = "https://jarvis-ai.pityergopotyka.workers.dev/api/auth/discord/callback";
const DISCORD_RETURN_URL = "https://jarvis-website.pityergopotyka.workers.dev/";

function discordError(message: string): Response {
	return Response.redirect(DISCORD_RETURN_URL + "?discord_error=" + encodeURIComponent(message), 302);
}

async function handleDiscordStart(env: Env): Promise<Response> {
	if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) return jsonResponse({ error: "A Discord-belépés még nincs teljesen beállítva." }, 503);
	const state = crypto.randomUUID();
	await env.DB.prepare("INSERT INTO oauth_states (id, provider, return_url, expires_at) VALUES (?, ?, ?, ?)")
		.bind(state, "discord", DISCORD_RETURN_URL, Date.now() + 10 * 60 * 1000).run();
	const authorize = new URL("https://discord.com/oauth2/authorize");
	authorize.searchParams.set("response_type", "code");
	authorize.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
	authorize.searchParams.set("scope", "identify email");
	authorize.searchParams.set("state", state);
	authorize.searchParams.set("redirect_uri", DISCORD_REDIRECT_URI);
	return Response.redirect(authorize.toString(), 302);
}

async function handleDiscordCallback(request: Request, env: Env): Promise<Response> {
	try {
		if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) return discordError("A Discord-belépés nincs beállítva.");
		const url = new URL(request.url);
		const code = url.searchParams.get("code");
		const state = url.searchParams.get("state");
		if (!code || !state) return discordError("Hiányos Discord-belépés.");
		const oauthState = await env.DB.prepare("SELECT return_url FROM oauth_states WHERE id=? AND provider=? AND expires_at>?")
			.bind(state, "discord", Date.now()).first<{ return_url: string }>();
		await env.DB.prepare("DELETE FROM oauth_states WHERE id=?").bind(state).run();
		if (!oauthState) return discordError("A Discord-belépés lejárt vagy érvénytelen.");
		const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				client_id: env.DISCORD_CLIENT_ID,
				client_secret: env.DISCORD_CLIENT_SECRET,
				grant_type: "authorization_code",
				code,
				redirect_uri: DISCORD_REDIRECT_URI,
			}).toString(),
		});
		if (!tokenResponse.ok) return discordError("A Discord-token ellenőrzése sikertelen.");
		const token = await tokenResponse.json() as { access_token?: string };
		if (!token.access_token) return discordError("A Discord nem adott vissza belépési tokent.");
		const profileResponse = await fetch("https://discord.com/api/v10/users/@me", {
			headers: { Authorization: "Bearer " + token.access_token },
		});
		if (!profileResponse.ok) return discordError("A Discord-profil lekérése sikertelen.");
		const discord = await profileResponse.json() as { id?: string; username?: string; global_name?: string | null; email?: string | null; verified?: boolean; avatar?: string | null };
		if (!discord.id) return discordError("Hiányos Discord-profil.");
		const now = Date.now();
		const userId = "usr_discord_" + discord.id;
		const email = (discord.email || ("discord_" + discord.id + "@jarvis.local")).toLowerCase();
		const displayName = discord.global_name || discord.username || "JARVIS felhasználó";
		const avatar = discord.avatar ? "https://cdn.discordapp.com/avatars/" + discord.id + "/" + discord.avatar + ".png" : null;
		const existing = await env.DB.prepare("SELECT id FROM users WHERE discord_sub=? OR email=? LIMIT 1").bind(discord.id, email).first<{ id: string }>();
		const finalUserId = existing?.id || userId;
		await env.DB.prepare("INSERT INTO users (id, discord_sub, email, display_name, avatar_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET discord_sub=excluded.discord_sub, email=excluded.email, display_name=excluded.display_name, avatar_url=excluded.avatar_url, updated_at=excluded.updated_at")
			.bind(finalUserId, discord.id, email, displayName, avatar, now, now).run();
		const session = crypto.randomUUID();
		await env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").bind(session, finalUserId, now + SESSION_DAYS * 86400000, now).run();
		return Response.redirect(oauthState.return_url + "?discord_session=" + encodeURIComponent(session), 302);
	} catch (error) {
		console.error("Discord auth error:", error);
		return discordError("A Discord-belépés most nem érhető el.");
	}
}

async function handleGoogleAuth(request: Request, env: Env): Promise<Response> {
	try {
		const body = await request.json() as { credential?: string };
		if (!body.credential || !env.GOOGLE_CLIENT_ID) return jsonResponse({ error: "A Google-belépés még nincs beállítva." }, 503);
		const tokenInfo = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(body.credential));
		if (!tokenInfo.ok) return jsonResponse({ error: "Érvénytelen Google-belépés." }, 401);
		const google = await tokenInfo.json() as { aud?: string; sub?: string; email?: string; email_verified?: string; name?: string; picture?: string };
		if (google.aud !== env.GOOGLE_CLIENT_ID || !google.sub || !google.email || google.email_verified !== "true") return jsonResponse({ error: "A Google-belépés ellenőrzése sikertelen." }, 401);
		const now = Date.now();
		const userId = "usr_" + google.sub;
		await env.DB.prepare("INSERT INTO users (id, google_sub, email, display_name, avatar_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email, display_name=excluded.display_name, avatar_url=excluded.avatar_url, updated_at=excluded.updated_at")
			.bind(userId, google.sub, google.email, google.name || google.email.split("@")[0], google.picture || null, now, now).run();
		const session = crypto.randomUUID();
		await env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").bind(session, userId, now + SESSION_DAYS * 86400000, now).run();
		const user = await env.DB.prepare("SELECT id, email, display_name, avatar_url FROM users WHERE id=?").bind(userId).first();
		return jsonResponse({ session, user });
	} catch (error) {
		console.error("Google auth error:", error);
		return jsonResponse({ error: "A Google-belépés most nem érhető el." }, 500);
	}
}

async function handleGoogleAccessToken(request: Request, env: Env): Promise<Response> {
	try {
		const body = await request.json() as { access_token?: string };
		if (!body.access_token || !env.GOOGLE_CLIENT_ID) return jsonResponse({ error: "A Google-belépés még nincs beállítva." }, 503);
		const tokenInfo = await fetch("https://oauth2.googleapis.com/tokeninfo?access_token=" + encodeURIComponent(body.access_token));
		if (!tokenInfo.ok) return jsonResponse({ error: "Érvénytelen Google-belépés." }, 401);
		const google = await tokenInfo.json() as { aud?: string; sub?: string; email?: string; email_verified?: string; name?: string; picture?: string };
		if (google.aud !== env.GOOGLE_CLIENT_ID || !google.sub || !google.email || google.email_verified !== "true") return jsonResponse({ error: "A Google-belépés ellenőrzése sikertelen." }, 401);
		const now = Date.now();
		const userId = "usr_" + google.sub;
		await env.DB.prepare("INSERT INTO users (id, google_sub, email, display_name, avatar_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email, display_name=excluded.display_name, avatar_url=excluded.avatar_url, updated_at=excluded.updated_at")
			.bind(userId, google.sub, google.email, google.name || google.email.split("@")[0], google.picture || null, now, now).run();
		const session = crypto.randomUUID();
		await env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").bind(session, userId, now + SESSION_DAYS * 86400000, now).run();
		const user = await env.DB.prepare("SELECT id, email, display_name, avatar_url FROM users WHERE id=?").bind(userId).first();
		return jsonResponse({ session, user });
	} catch (error) {
		console.error("Google access-token auth error:", error);
		return jsonResponse({ error: "A Google-belépés most nem érhető el." }, 500);
	}
}

async function handleMe(request: Request, env: Env): Promise<Response> {
	const user = await currentUser(request, env);
	return user ? jsonResponse({ user }) : jsonResponse({ error: "Nincs bejelentkezve." }, 401);
}

async function handleLogout(request: Request, env: Env): Promise<Response> {
	const token = bearer(request);
	if (token) await env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(token).run();
	return jsonResponse({ ok: true });
}

async function handleUpdateAccount(request: Request, env: Env): Promise<Response> {
	const user = await currentUser(request, env);
	if (!user) return jsonResponse({ error: "Nincs bejelentkezve." }, 401);
	try {
		const body = await request.json() as { display_name?: string; avatar_url?: string | null };
		const name = typeof body.display_name === "string" ? body.display_name.trim().slice(0, 60) : user.display_name;
		let avatar = user.avatar_url;
		if (body.avatar_url === null || body.avatar_url === "") avatar = null;
		else if (typeof body.avatar_url === "string") {
			const value = body.avatar_url.trim().slice(0, 700000);
			const validDataImage = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);
			if (!value.startsWith("http://") && !value.startsWith("https://") && !validDataImage) return jsonResponse({ error: "A profilképnek képfájlnak vagy HTTPS-képlinknek kell lennie." }, 400);
			avatar = value;
		}
		if (!name) return jsonResponse({ error: "A név nem lehet üres." }, 400);
		await env.DB.prepare("UPDATE users SET display_name=?, avatar_url=?, updated_at=? WHERE id=?").bind(name, avatar, Date.now(), user.id).run();
		return jsonResponse({ user: { ...user, display_name: name, avatar_url: avatar } });
	} catch {
		return jsonResponse({ error: "A profil mentése sikertelen." }, 400);
	}
}

async function handleDeleteAccount(request: Request, env: Env): Promise<Response> {
	const user = await currentUser(request, env);
	if (!user) return jsonResponse({ error: "Nincs bejelentkezve." }, 401);
	await env.DB.prepare("DELETE FROM users WHERE id=?").bind(user.id).run();
	return jsonResponse({ ok: true });
}

async function handleListChats(request: Request, env: Env): Promise<Response> {
	const user = await currentUser(request, env);
	if (!user) return jsonResponse({ error: "Nincs bejelentkezve." }, 401);
	const result = await env.DB.prepare("SELECT id, title, created_at, updated_at FROM conversations WHERE user_id=? ORDER BY updated_at DESC LIMIT 50").bind(user.id).all();
	return jsonResponse({ chats: result.results });
}

async function handleCreateChat(request: Request, env: Env): Promise<Response> {
	const user = await currentUser(request, env);
	if (!user) return jsonResponse({ error: "Nincs bejelentkezve." }, 401);
	const body = await request.json() as { title?: string };
	const id = crypto.randomUUID(), now = Date.now(), title = (body.title || "Új beszélgetés").trim().slice(0, 80) || "Új beszélgetés";
	await env.DB.prepare("INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(id, user.id, title, now, now).run();
	return jsonResponse({ id, title, created_at: now, updated_at: now }, 201);
}

async function ownedChat(request: Request, env: Env, id: string) {
	const user = await currentUser(request, env);
	if (!user) return { user: null, chat: null };
	const chat = await env.DB.prepare("SELECT id, title, created_at, updated_at FROM conversations WHERE id=? AND user_id=?").bind(id, user.id).first();
	return { user, chat };
}

async function handleGetChat(request: Request, env: Env, url: URL): Promise<Response> {
	const id = url.pathname.slice("/api/chats/".length);
	const { user, chat } = await ownedChat(request, env, id);
	if (!user) return jsonResponse({ error: "Nincs bejelentkezve." }, 401);
	if (!chat) return jsonResponse({ error: "A beszélgetés nem található." }, 404);
	const messages = await env.DB.prepare("SELECT role, content, created_at FROM messages WHERE conversation_id=? ORDER BY created_at ASC").bind(id).all();
	return jsonResponse({ chat, messages: messages.results });
}

async function handleRenameChat(request: Request, env: Env, url: URL): Promise<Response> {
	const id = url.pathname.slice("/api/chats/".length), { user, chat } = await ownedChat(request, env, id);
	if (!user) return jsonResponse({ error: "Nincs bejelentkezve." }, 401);
	if (!chat) return jsonResponse({ error: "A beszélgetés nem található." }, 404);
	const body = await request.json() as { title?: string }, title = (body.title || "").trim().slice(0, 80);
	if (!title) return jsonResponse({ error: "A cím nem lehet üres." }, 400);
	await env.DB.prepare("UPDATE conversations SET title=?, updated_at=? WHERE id=? AND user_id=?").bind(title, Date.now(), id, user.id).run();
	return jsonResponse({ ok: true, title });
}

async function handleAddMessage(request: Request, env: Env, url: URL): Promise<Response> {
	const id = url.pathname.split("/")[3], { user, chat } = await ownedChat(request, env, id);
	if (!user) return jsonResponse({ error: "Nincs bejelentkezve." }, 401);
	if (!chat) return jsonResponse({ error: "A beszélgetés nem található." }, 404);
	const body = await request.json() as { role?: string; content?: string };
	if (!body.content || !["user", "assistant"].includes(body.role || "")) return jsonResponse({ error: "Érvénytelen üzenet." }, 400);
	await env.DB.prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)").bind(crypto.randomUUID(), id, body.role, body.content.slice(0, 50000), Date.now()).run();
	await env.DB.prepare("UPDATE conversations SET updated_at=? WHERE id=?").bind(Date.now(), id).run();
	return jsonResponse({ ok: true });
}

async function handleDeleteChat(request: Request, env: Env, url: URL): Promise<Response> {
	const id = url.pathname.slice("/api/chats/".length), { user, chat } = await ownedChat(request, env, id);
	if (!user) return jsonResponse({ error: "Nincs bejelentkezve." }, 401);
	if (!chat) return jsonResponse({ error: "A beszélgetés nem található." }, 404);
	await env.DB.prepare("DELETE FROM conversations WHERE id=? AND user_id=?").bind(id, user.id).run();
	return jsonResponse({ ok: true });
}

/**
 * Handles chat API requests
 */
async function handleChatRequest(
	request: Request,
	env: Env,
): Promise<Response> {
	try {
		// Parse JSON request body
		const { messages = [] } = (await request.json()) as {
			messages: ChatMessage[];
		};

		// Add system prompt if not present
		if (!messages.some((msg) => msg.role === "system")) {
			messages.unshift({ role: "system", content: SYSTEM_PROMPT });
		}

		messages.push({
			role: "system",
			content: "Use the Hungarian form of address \"uram\" only when it sounds natural and useful. Do not force it into every response, and never repeat it unnecessarily.",
		});

		if (messages.some((msg) => msg.role === "user" && asksAboutLatestUpdate(msg.content))) {
			const latestUpdate = await getLatestUpdate();
			messages.push({
				role: "system",
				content: latestUpdate
					? `When asked about the latest update, answer exactly with this current information: ${latestUpdate}`
					: "When asked about the latest update, say that the update information is temporarily unavailable.",
			});
		}

		const inputs = {
			messages,
			max_tokens: 512,
			stream: true,
		} satisfies AiTextGenerationInput & { stream: true };

		const stream = await env.AI.run<typeof MODEL_ID>(MODEL_ID, inputs, {
			// Uncomment to use AI Gateway
			// gateway: {
			//   id: "YOUR_GATEWAY_ID", // Replace with your AI Gateway ID
			//   skipCache: false,      // Set to true to bypass cache
			//   cacheTtl: 3600,        // Cache time-to-live in seconds
			// },
		});

		return new Response(stream, {
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache",
				connection: "keep-alive",
				...Object.fromEntries(apiCorsHeaders()),
			},
		});
	} catch (error) {
		console.error("Error processing chat request:", error);
		return new Response(
			JSON.stringify({ error: "Failed to process request" }),
			{
				status: 500,
				headers: {
					"content-type": "application/json",
					...Object.fromEntries(apiCorsHeaders()),
				},
			},
		);
	}
}
