// Talking to the OpenAI-compatible model server: one call, read as a stream of
// chunks. Every failure becomes a code from the error list in PLANNING.md:
// before the stream as a ModelFailure (sent as an HTTP error), during it as a
// thrown ModelStreamError (sent as RUN_ERROR).

export type ModelConfig = { baseUrl: string; modelName: string };

export type ModelFailure = { status: number; code: string; message: string };

export type ModelCall = {
  body: ReadableStream<Uint8Array>;
  // Aborting closes the connection, so the model stops generating.
  abort: AbortController;
};

export type ModelChunk = {
  choices?: Array<{
    finish_reason?: string | null;
    delta?: {
      content?: string;
      tool_calls?: Array<{
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
};

export class ModelStreamError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const CONNECTION_TIMEOUT_MS = 30_000;
const STALL_TIMEOUT_MS = 45_000;

// Passed to abort(reason), so a catch block can tell who aborted.
const ABORT_REASON = {
  CONNECTION_TIMEOUT: "CONNECTION_TIMEOUT",
  MODEL_STALLED: "MODEL_STALLED",
} as const;

// Sends one chat completion request and waits for the response headers, at
// most 30 s. Returns the body to read, or the failure to answer with.
export async function callModel(
  config: ModelConfig,
  request: Record<string, unknown>,
): Promise<
  { ok: true; call: ModelCall } | { ok: false; failure: ModelFailure }
> {
  const abort = new AbortController();
  const connectionTimer = setTimeout(() => {
    abort.abort(ABORT_REASON.CONNECTION_TIMEOUT);
  }, CONNECTION_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: abort.signal,
      body: JSON.stringify({
        model: config.modelName,
        stream: true,
        ...request,
      }),
    });
  } catch {
    if (abort.signal.reason === ABORT_REASON.CONNECTION_TIMEOUT) {
      return failed(
        504,
        "MODEL_TIMEOUT",
        "The model took longer than 30s to respond. Check mlx-serve or try a smaller snippet.",
      );
    }
    return failed(
      503,
      "MODEL_UNREACHABLE",
      "Could not reach mlx-serve. Start the model server and check MODEL_BASE_URL.",
    );
  } finally {
    clearTimeout(connectionTimer);
  }

  // 404 is how model servers say "unknown model". mlx-serve answers 400 to a
  // malformed request instead, which is a bug here, not a missing model.
  if (!response.ok) {
    abort.abort();
    if (response.status === 404) {
      return failed(
        503,
        "MODEL_NOT_LOADED",
        "Model not loaded. Check MODEL_NAME and ensure it is loaded in mlx-serve.",
      );
    }
    return failed(
      502,
      "MODEL_ERROR",
      `The model server rejected the request or failed (HTTP ${response.status}).`,
    );
  }

  if (!response.body) {
    return failed(
      502,
      "MODEL_ERROR",
      "The model server returned an empty response.",
    );
  }

  return { ok: true, call: { body: response.body, abort } };
}

const failed = (status: number, code: string, message: string) =>
  ({ ok: false, failure: { status, code, message } }) as const;

// Reads the model's SSE stream and yields one parsed chunk per `data:` line.
// Throws ModelStreamError for: 45 s without a data line, a dropped connection,
// a stream that ends without [DONE], a line that is not JSON, and the output
// limit. Whatever way the loop ends, the timer is cleared and the model
// connection closed.
export async function* readModelChunks(
  call: ModelCall,
): AsyncGenerator<ModelChunk> {
  const reader = call.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawDone = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  // Debounce: every data line restarts the 45 s. `: keepalive` comments do not.
  const resetIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      call.abort.abort(ABORT_REASON.MODEL_STALLED);
    }, STALL_TIMEOUT_MS);
  };

  // Returns the chunk, or null for lines that carry none.
  const parseLine = (rawLine: string): ModelChunk | null => {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) return null;
    resetIdleTimer();

    const payload = line.replace(/^data:\s*/, "");
    if (payload === "[DONE]") {
      sawDone = true;
      return null;
    }
    try {
      return JSON.parse(payload) as ModelChunk;
    } catch {
      throw new ModelStreamError(
        "MODEL_BAD_RESPONSE",
        "Received an unreadable response from the model server.",
      );
    }
  };

  // The chunk is yielded first, so text that arrives with finish_reason is kept.
  async function* handle(line: string) {
    const chunk = parseLine(line);
    if (!chunk) return;
    yield chunk;
    if (chunk.choices?.[0]?.finish_reason === "length") {
      throw new ModelStreamError(
        "MODEL_OUTPUT_LIMIT",
        "The review reached the model's maximum length. Try reviewing a smaller snippet.",
      );
    }
  }

  try {
    resetIdleTimer();

    while (true) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch {
        if (call.abort.signal.reason === ABORT_REASON.MODEL_STALLED) {
          throw new ModelStreamError(
            "MODEL_STALLED",
            "The model stopped responding for 45s.",
          );
        }
        throw new ModelStreamError(
          "MODEL_DISCONNECTED",
          "The connection to the model server was interrupted.",
        );
      }
      if (result.done) break;

      buffer += decoder.decode(result.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) yield* handle(line);
    }

    // The last line may arrive without a trailing newline.
    buffer += decoder.decode();
    if (buffer.trim() !== "") yield* handle(buffer);

    if (!sawDone) {
      throw new ModelStreamError(
        "MODEL_DISCONNECTED",
        "The model ended the response early.",
      );
    }
  } finally {
    clearTimeout(idleTimer);
    if (!call.abort.signal.aborted) call.abort.abort();
  }
}
