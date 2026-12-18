## Canonical System Design Pin

> **Authority:** This repository is pinned to [`tarx-ai/tarx-system-design@v1`](https://github.com/tarx-ai/tarx-system-design/releases/tag/v1) (commit `669846763bb2798e33cbf8ebc064e0ab0daacd38`). Every coding model working in this repository MUST read `tarx-ai/tarx-system-design@v1` (`00-INDEX.md` through `06-DECISIONS.md`, including `04-CONTRACTS/`) before making changes and MUST stay inside the layers declared below. If anything in this repository conflicts with `tarx-ai/tarx-system-design@v1`, the system-design repository wins.

Authority order within the canonical repository (`00-INDEX.md`):

1. **`06-DECISIONS.md`** — Append-only Founder Decisions (`FD-001` onward). Highest authority; only a newer Founder Decision may supersede an earlier one.
2. **`01-NORTH-STAR.md`** — Ranked product priorities, monetization thesis, and scope guardrails.
3. **`02-LAYERS.md`** — Canonical 7-layer architecture stack, call directions, and hard security boundaries.
4. **`03-MODEL-SLOTS.md`** — The 3-slot / 2-weight model topology, ports, adapter rules, and naming law.
5. **`04-CONTRACTS/`** — Machine-readable OpenAPI 3.1 and JSON Schema (Draft 2020-12) wire contracts.
6. **`05-REPO-MAP.md`** — Authoritative repository-to-layer ownership map and list of superseded canonical folders.

### Ownership for `tarx-ai/tarx-cli` (from `05-REPO-MAP.md`)

| Status | Owned Layer(s) | Primary Responsibility | Forbidden Layers / Scope |
|---|---|---|---|
| ACTIVE | Layer 1 (CLI Surface), Layer 7 (Computer Use & Developer CLI Binding) | Command-line interface and local computer-use execution paired with `tarx-computer-use` | Layer 2 hosted gateway billing, Layer 4 node sharding |

Changes that cross into the forbidden layers are rejected by the architecture boundary check. Do not re-implement layers owned by another repository; call through governed contracts in `tarx-ai/tarx-system-design/04-CONTRACTS/`.

### Standing rules

- **Naming law:** Never write base-model vendor or family names, parameter-count labels tied to base weights, weight-format suffixes, or quantization tags in code, docs, filenames, commit messages, or logs. Use only `tarx/t-supercomputer` and `tarx-local`.
- **Mechanical gates only, no manual founder PR review:** John Wantz does not review or approve pull requests. Every PR must pass `CI`, `gitleaks`, `model-name-guard`, `supercomputer-review`, and the architecture boundary check, and auto-merges when all gates are green. Never weaken or bypass these gates.
- **No competing canonical docs:** Do not declare a new canonical architecture, contract, or source of truth in this repository.
- **Securist separation:** Securist security product code and documentation stay in `Securist-InfoSec`, never in `tarx-ai`.
- **Secrets:** Never commit or print secrets; keep keys separate per surface.
- Computer Use is owned jointly with `tarx-ai/tarx-computer-use` (drivers/actions); this repo owns the CLI harness/invocation.
