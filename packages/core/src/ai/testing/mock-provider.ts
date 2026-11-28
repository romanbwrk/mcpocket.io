import { createServer, type IncomingHttpHeaders, type Server } from "node:http"
import type { AddressInfo } from "node:net"

/**
 * A local HTTP server impersonating an OpenAI-compatible provider, for tests
 * (adapter, connections, endpoint execution). Never call a real provider in
 * tests.
 *
 *   const provider = await startMockProvider()
 *   provider.baseUrl // http://127.0.0.1:<port>/v1
 *   provider.respond = (req) => ({ status: 401, body: { error: { message: "bad key" } } })
 *   await provider.close()
 */

export type MockRequest = {
  method: string
  /** Path without the `/v1` prefix, e.g. `/models`. */
  path: string
  headers: IncomingHttpHeaders
  /** Parsed JSON body (or the raw text, or null). */
  body: unknown
}

export type MockResponse = {
  status?: number
  /** Object → JSON; string → sent as-is. */
  body?: unknown
  headers?: Record<string, string>
  /** Wait this long before answering (timeouts). */
  delayMs?: number
}

export type MockProvider = {
  baseUrl: string
  requests: MockRequest[]
  /** Override per test; default: `defaultMockResponse`. */
  respond: (request: MockRequest) => MockResponse
  close(): Promise<void>
}

export const MOCK_MODELS = [
  { id: "openai/gpt-4o-mini", name: "GPT-4o mini", context_length: 128000 },
  { id: "meta-llama/llama-3.1-8b-instruct" },
]

export function mockChatCompletion(
  content: string,
  usage: Record<string, number> = {
    prompt_tokens: 10,
    completion_tokens: 5,
    total_tokens: 15,
  }
) {
  return {
    id: "chatcmpl-mock",
    object: "chat.completion",
    model: "openai/gpt-4o-mini",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: "stop",
      },
    ],
    usage,
  }
}

export function defaultMockResponse(request: MockRequest): MockResponse {
  if (request.method === "GET" && request.path === "/models") {
    return { body: { object: "list", data: MOCK_MODELS } }
  }
  if (request.method === "POST" && request.path === "/chat/completions") {
    return { body: mockChatCompletion("Hello from the mock provider") }
  }
  return { status: 404, body: { error: { message: "Not found" } } }
}

export async function startMockProvider(): Promise<MockProvider> {
  const provider: Omit<MockProvider, "baseUrl" | "close"> = {
    requests: [],
    respond: defaultMockResponse,
  }
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (c: Buffer) => chunks.push(c))
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8")
      let body: unknown = text || null
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        // keep text
      }
      const request: MockRequest = {
        method: req.method ?? "GET",
        path: (req.url ?? "/").replace(/^\/v1/, ""),
        headers: req.headers,
        body,
      }
      provider.requests.push(request)
      const {
        status = 200,
        body: out,
        headers = {},
        delayMs,
      } = provider.respond(request)
      const send = () => {
        if (res.destroyed) return
        const payload =
          typeof out === "string"
            ? out
            : out === undefined
              ? ""
              : JSON.stringify(out)
        res.writeHead(status, {
          "content-type":
            typeof out === "string" ? "text/plain" : "application/json",
          ...headers,
        })
        res.end(payload)
      }
      if (delayMs) setTimeout(send, delayMs)
      else send()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  return Object.assign(provider, {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  })
}
