# BloodStream

**BloodStream** — a streaming LLM reverse proxy written in [Blood](https://github.com/anomalyco/blood), built from the official `llm-gateway` example at tag `v0.0.28` and packaged as a standalone project.

It accepts OpenAI-style streaming requests on loopback, forwards them (including the caller's `Authorization` header) to a single upstream, and streams the response back chunk by chunk. One reactor thread owns all sockets; a small worker pool only does per-request setup.

> **Status: pre-alpha / experimental.** Blood itself is pre-alpha and its Windows target is experimental. The TLS stack used for `https://` upstreams (`tls.Unaudited`) is unaudited. This gateway is not hardened for production: it listens on loopback only, has no authentication of its own, and the caller supplies the provider API key on every request.

## Features

- `POST /v1/chat/completions` and `GET /v1/stream` proxied to one upstream; `GET /healthz` answers `ok`.
- Caller's `Authorization` header forwarded to the upstream (headers are not otherwise passed through).
- `--path-prefix`: prepend a path to upstream routes, e.g. `/v1beta/openai` for Gemini's OpenAI-compatible endpoint.
- HTTPS upstreams supported via Blood's `tls.Unaudited` layer (pre-alpha, unaudited); plain HTTP upstreams and the self-test use the fail-closed `tls.Disabled`.
- Self-contained loopback self-test that holds 1,024 slow concurrent streams open — no network or API key needed.
- Zero-dependency Node mock upstream in `tools/` for local testing.

## Requirements

- **Blood 0.0.28** (`blood --version`). Other versions may need syntax/API updates.
- On Windows: LLVM/Clang + `lld-link` (the compiler finds them; add `C:\Program Files\LLVM\bin` to `PATH` if not), plus VS Build Tools and a Windows SDK.
- Node.js only for the optional mock upstream.

First-party dependencies (`http`, `tls`, and their transitive deps) are declared with `source: .Blood` and pinned in `package.lock`, so the compiler fetches them automatically on first build.

## Build

```sh
blood check
blood test
blood build llm_gateway.main -o llm-gateway.exe
```

On Linux/macOS the output name can be `llm-gateway`; the source is unchanged.

## Usage

```sh
# Loopback self-test (default): 1024 streams, ~65 s
./llm-gateway.exe

# Quick smoke: 64 streams for 3 s
./llm-gateway.exe --streams 64 --duration-ms 3000 --interval-ms 500

# Proxy mode
./llm-gateway.exe --serve --upstream http://127.0.0.1:9000 --port 8080

# Proxy to Gemini's OpenAI-compatible endpoint
./llm-gateway.exe --serve \
  --upstream https://generativelanguage.googleapis.com \
  --path-prefix /v1beta/openai \
  --port 8080
```

A passing self-test prints a line like:

```
PASS streams=1024 peak=1024 workers=4 elapsed_ms=65220 chunks_each=13
```

Exit codes: `0` pass, `1` self-test failed, `2` could not start.

### Options

| Flag | Default | Meaning |
|---|---|---|
| `--self-test` | on (default) | Run the loopback acceptance test |
| `--serve` | off | Proxy to `--upstream` until killed instead of testing |
| `--streams <N>` | `1024` | Concurrent streams to hold open, or to allow with `--serve` |
| `--duration-ms <MS>` | `65000` | Least time each self-test stream stays open (max 86,400,000) |
| `--interval-ms <MS>` | `5000` | Gap between tokens, up to 50000 |
| `--chunks <K>` | duration / interval | Tokens per stream (rounded up) |
| `--workers <W>` | `0` (auto) | Gateway worker tasks |
| `--upstream <URL>` | — | Upstream origin for `--serve`, e.g. `http://127.0.0.1:9000` (no path) |
| `--path-prefix <PATH>` | empty | Path prefix prepended to upstream routes, e.g. `/v1beta/openai`; must start with `/`; trailing slashes and a lone `/` are ignored |
| `--port <PORT>` | `8080` | Loopback port for `--serve` |

### Routes

| Route | Behaviour |
|---|---|
| `POST /v1/chat/completions` | Proxied to `<upstream><prefix>/v1/chat/completions` with the same JSON body |
| `GET /v1/stream` | Proxied to `<upstream><prefix>/v1/stream` with the same query string |
| `GET /healthz` | Answered locally with `200 ok` |

The gateway never stores or injects credentials — pass the provider key in the `Authorization` header of each request:

```sh
curl -N http://127.0.0.1:8080/v1/chat/completions \
  -H "Authorization: Bearer $GEMINI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"gemini-3.5-flash-lite","stream":true,"messages":[{"role":"user","content":"hi"}]}'
```

Verified against Gemini (`gemini-3.5-flash-lite`) through `--upstream https://generativelanguage.googleapis.com --path-prefix /v1beta/openai`: `200 OK`, SSE chunks streamed, ending with `data: [DONE]`.

## Local test with the mock upstream

`tools/mock-upstream.mjs` (Node stdlib only) serves OpenAI-style SSE on `127.0.0.1:9000`. Give it an optional expected path prefix; mismatches return `404` and are logged.

```sh
node tools/mock-upstream.mjs 9000 /v1beta/openai

# in another terminal
./llm-gateway.exe --serve --upstream http://127.0.0.1:9000 --path-prefix /v1beta/openai --port 8080

curl -s http://127.0.0.1:8080/healthz
curl -N -X POST http://127.0.0.1:8080/v1/chat/completions \
  -H "Authorization: Bearer test-key" -H "Content-Type: application/json" \
  -d '{"stream":true}'
```

The mock logs each request with the URL, whether `Authorization` was present, body size, and `prefix=ok`.

## Project layout

```
package.blood            manifest (entry llm_gateway.main, deps http + tls, transitive grants)
package.lock             pinned dependency lock
src/main.blood           gateway, self-test, CLI, unit tests
tools/mock-upstream.mjs  local SSE mock upstream
```

## Limitations

- `--serve` listens on `127.0.0.1` only, without TLS or authentication of its own.
- Plain HTTP and private upstream addresses are allowed (needed by the self-test).
- The self-test holds both ends of every connection: ~4 sockets per stream (~4,100 at the default of 1024). `--serve` uses about 2 per stream. Raise the descriptor limit if your OS needs it (on Linux/macOS: `ulimit -n 8192`); the program checks for room first and reports if there isn't enough.
- After 5 minutes a cached DNS entry expires and the next lookup runs on the reactor thread.
- HTTPS upstream verification requires the system trust store; TLS and crypto are early pre-alpha and unaudited.
- Only IPv4 dialing is used by the HTTP client.
- If Blood fails to find Clang/`lld-link` on Windows, add `C:\Program Files\LLVM\bin` to `PATH`. If the binary crashes with an illegal instruction, set `BLOOD_CPU=x86-64`.

## Credits

Based on the `llm-gateway` example in [anomalyco/blood](https://github.com/anomalyco/blood) at tag `v0.0.28`, MIT License, Copyright (c) 2026 Anomaly (see `LICENSE`).

Local changes on top of the example (BloodStream):

- standalone package manifest (`source: .Blood`, transitive grants, `package.lock`)
- `--path-prefix` flag with validation and unit tests
- `https://` upstream support via `tls.Unaudited` when `--serve` targets an HTTPS origin
- `tools/mock-upstream.mjs` with optional path-prefix assertion
