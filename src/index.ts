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
const MODEL_ID = "@cf/meta/llama-3.1-8b-instruct-fp8";

// Default system prompt
const SYSTEM_PROMPT =
	"You are a helpful, friendly assistant. Provide concise and accurate responses.";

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
		if (url.pathname.startsWith("/api/sound-pack/")) {
			return handleSoundPackRequest(request, url);
		}

		if (url.pathname === "/api/chat") {
			// Handle POST requests for chat
			if (request.method === "POST") {
				return handleChatRequest(request, env);
			}

			// Method not allowed for other request types
			return new Response("Method not allowed", { status: 405 });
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

function soundPackCorsHeaders(): Headers {
	return new Headers({
		"access-control-allow-origin": "*",
		"access-control-allow-methods": "GET, OPTIONS",
		"access-control-allow-headers": "Content-Type",
		"cache-control": "public, max-age=31536000, immutable",
	});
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

		const inputs = {
			messages,
			max_tokens: 1024,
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
			},
		});
	} catch (error) {
		console.error("Error processing chat request:", error);
		return new Response(
			JSON.stringify({ error: "Failed to process request" }),
			{
				status: 500,
				headers: { "content-type": "application/json" },
			},
		);
	}
}
