# TARX CLI

TARX. The last agent you’ll ever need. Try a task at [tarx.com](https://www.tarx.com); the CLI is optional.

> Public developer preview. Installing the CLI does not install a model or background service.

Check what is available with `tarx version`, `tarx help`, and `tarx readiness`.

## Terminal interface

Interactive terminals show a route-labeled input frame, compact command hints and separated replies. `/help` shows all commands. Narrow/dumb terminals and redirected output stay plain; `NO_COLOR` disables color. A selected local route does not imply model availability.

## Local capabilities and explicit extra compute (CLI 1.5.0)

Installing the CLI still starts no model or service. Existing installs without a personal runtime keep a clearly labeled **remote supercomputer conversation**; they are not private/local-ready.

To use an already running personal model, configure its loopback OpenAI-compatible endpoint in the local shell before launching TARX:

```sh
export TARX_PERSONAL_RUNTIME_URL=http://127.0.0.1:YOUR_PORT/v1
export TARX_PERSONAL_RUNTIME_MODEL=YOUR_LOCAL_MODEL_ID
tarx
```

Replace `YOUR_PORT` and `YOUR_LOCAL_MODEL_ID` with the values for that existing runtime. If that service requires authentication, set `TARX_PERSONAL_RUNTIME_KEY` locally using its own credential. Never reuse the cloud `TARX_CHAT_KEY` or paste credentials into chat. No founder-specific path, model or key is assumed.

For a persistent per-user setup, an operator may instead create `~/.tarx/state/personal-runtime.json` (owner-only permissions `0600`) with `url`, `model`, and an optional `key_file` pointing to that user's existing owner-only credential file inside their home directory. Environment settings override those fields. No secret is copied into the profile. A malformed, shared-readable or broken profile blocks personal mode; it never selects remote chat instead.

Personal mode sends conversation only to that loopback runtime, with its local model ID and local credential. It makes no automatic account-label lookup. Invalid configuration, redirects, rejection or downtime fail closed with no supercomputer fallback. `/private` selects this mode and clears prior context; without configuration it remains blocked. `/remote` explicitly starts a separate remote conversation and clears prior private context. History is bounded, session-only and cleared when its destination or account changes.

For extra compute, enter `/compute` followed by a task you approve for the supercomputer. Only that task is sent through the existing authenticated compute gateway—no private history, account-label prompt, adapter or local credential. Credential/private-path markers are refused as an additional safeguard; explicit task selection is the boundary, not automatic detection of all sensitive language. Successful results return to local context for follow-up. A task failure does not automatically retry. This is text-request routing, not a new durable Eve task receipt or background worker claim.

These controls do not provision models, add tools, start training or prove personal-model readiness on every installation.

## Daemon v2

The local coordination core is being rebuilt in [`daemon/`](daemon/README.md): one SQLite/WAL ledger per install, fenced task leases, one active task per account/install, a transactional outbox, event deduplication, lease-expiry recovery that never replays uncertain work, and a service supervisor that verifies PID identity before signaling.

It is a source-reviewed core, not an installed service. The existing runtime modules remain the execution adapters until the migration gates in [`daemon/MIGRATION.md`](daemon/MIGRATION.md) are met. `daemon/bin/tarxd --check --state-dir DIR` is the only current entrypoint.

## Optional local runtime

The runtime package requires Node.js24 or newer, npm, Python3, and curl:

```sh
tarx runtime install
```

This installs pinned dependencies into a versioned directory and starts nothing. A failed download or dependency install preserves the previous runtime.

Run `tarx`, then `/signin` to connect the CLI account. Runtime pairing requires that saved verified sign-in. Use `tarx runtime help` for challenge, approval and read-only listener commands. See [runtime setup](runtime/README.md).

Browser task submission and automatic worker setup are not included yet. An existing loopback Eve worker is required for read/attach. Windows setup and OS restart recovery are not verified.

The source also includes a channel-bound computer executor and browser bridge.
They remain unavailable until a trusted native host supplies verified artifacts,
an account-bound task and explicit native consent; ordinary CLI installation or
pairing does not activate them. See [computer task boundaries](runtime/COMPUTER.md).

## Public proofs in this stack

| Proof | Where |
| --- | --- |
| Fail-closed local/remote inference preflight | `tarx route check local` / `remote` (this repo) |
| Four-host MCP install matrix | [fixtures](tests/fixtures/mcp/) + matrix below |
| Portable proposal → decision → evidence | [governed-agent-contracts](https://github.com/tarx-ai/governed-agent-contracts) |
| Enterprise Foundry/local/deny → TARX runtimes | [palantir-aip-local-first](https://github.com/wantzjt/palantir-aip-local-first) |
| Computer-canonical Desktop entry | [tarx-desktop](https://github.com/tarx-ai/tarx-desktop) |

**Computer by default. Supercomputer by permission.**

## What it demonstrates

- Local inference and embeddings through a local inference engine
- Health checks and diagnostics across the TARX runtime
- MCP configuration for Claude Desktop, Claude Code, Cursor, and VS Code
- Project spaces, semantic search, and an opt-in mesh surface
- A portable POSIX shell client for macOS, Linux, and Windows PowerShell

```mermaid
flowchart LR
    CLI["TARX CLI"] --> Runtime["Local TARX runtime"]
    Runtime --> Inference["Inference · :11435"]
    Runtime --> Mesh["Mesh · :11436"]
    Runtime --> Embeddings["Embeddings · :11437"]
    Runtime --> Cognitive["Cognitive status · :11438"]
    CLI --> MCP["MCP clients"]
    MCP --> Remote["Public TARX MCP"]
    MCP --> Core["Local tarx-core"]
```

## Quick start

The current CLI expects a local inference engine, Python 3 for safe MCP configuration
merges, and TARX model/runtime assets installed in the standard TARX data
directory.

```sh
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/tarx-ai/tarx-cli/main/install.sh | sh
# Windows PowerShell (no login)
irm https://raw.githubusercontent.com/tarx-ai/tarx-cli/main/install.ps1 | iex
tarx --version
tarx help
tarx doctor
tarx start
tarx status
```

Connect a supported AI client:

```sh
tarx mcp add claude
tarx mcp add cc
tarx mcp add cursor
tarx mcp add vscode
tarx mcp status
```

Run `tarx help` for the complete command list.

## Route preflight

TARX can prove an inference route before a workflow depends on it:

```sh
tarx route check local
```

The local check sends one bounded, one-token request to the loopback inference
server. It distinguishes endpoint, authentication, model-access, availability,
and timeout failures without printing credentials or response bodies.

Remote inference remains fail-closed. Checking a remote route requires explicit
approval plus an HTTPS endpoint, model, and credential:

```sh
TARX_ALLOW_REMOTE_INFERENCE=1 \
TARX_REMOTE_INFERENCE_URL=https://inference.example.com/v1 \
TARX_REMOTE_INFERENCE_MODEL=approved-model \
TARX_REMOTE_INFERENCE_API_KEY=... \
tarx route check remote
```

For an intentional offline installation, `tarx route check remote --offline`
makes no network request and leaves remote inference disabled. The optional
`TARX_ROUTE_PREFLIGHT_TIMEOUT_SECONDS` setting defaults to 10 seconds.

## Runtime ports

| Port | Service |
| ---: | --- |
| 11435 | Local inference |
| 11436 | Mesh |
| 11437 | Embeddings |
| 11438 | Cognitive engine status |

Services bind to localhost by default. MCP configuration changes are backed up,
merged, validated, and written without replacing unrelated client settings.
The CLI uses each client's documented configuration envelope: `mcpServers` for
Claude and Cursor, and `servers` with explicit transport types for VS Code.
The tested [host adapter fixtures](tests/fixtures/mcp/README.md) document the
translation and merge invariants behind those client-specific writes.

### MCP host interop matrix

| Host | Envelope | Local stdio | Remote HTTP | Merge guarantee |
| --- | --- | --- | --- | --- |
| Claude Desktop | `mcpServers` | `command`, `args`, `env` | `url` | Preserve unknown third-party servers |
| Claude Code | `mcpServers` | `command`, `args`, `env` | `url` | Same as Desktop; fail-closed on invalid JSON |
| Cursor | `mcpServers` | `command`, `args`, `env` | `url` / host fields | Idempotent rewrite; backup before write |
| VS Code | `servers` | `type: "stdio"`, `command`, `args`, `env` | `type: "http"`, `url` | Never write Claude-shaped config into VS Code |

Fixtures live under `tests/fixtures/mcp/` and are exercised by
`tests/test-mcp-config.sh`. This matrix is also evidence for
[MCP issue #292](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/292)
and [SEP-2633](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2633).

## Public boundary

This repository contains the public CLI and a health-canary schema. It does not
publish TARX's proprietary cognitive engine, orchestration control plane,
internal operations tools, model weights, or production infrastructure.

See [health/schema.json](health/schema.json) for the current public health
contract.

## Development

No build step is required.

```sh
sh -n tarx
shellcheck -S warning tarx
./tarx version
./tarx help
sh tests/test-mcp-config.sh
sh tests/test-route-preflight.sh
```

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
Report security issues using [SECURITY.md](SECURITY.md), not a public issue.

## TARX

- [CLI installer](https://cli.tarx.com/install)
- [Windows installer](https://raw.githubusercontent.com/tarx-ai/tarx-cli/main/install.ps1)
- [Documentation](https://tarx.com/docs)
- [TARX on GitHub](https://github.com/tarx-ai)
