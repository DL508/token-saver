# Harness configs

Copy-paste starting points for pointing each tool at a running Token-Saver proxy (`npm run proxy`).

- `claude-code.env.sh` — environment variables for Claude Code (source it, then run `claude`).
- `codex-config.toml` — a Codex CLI provider block for `~/.codex/config.toml`.
- `openai-sdk.env.sh` — environment variables for any OpenAI-SDK tool.
- `opencode.jsonc` — the OpenCode v2 plugin entry.
- `gemini-and-bedrock.md` — pointing Gemini and Amazon Bedrock (API-key) clients at Token-Saver.

All assume the default port 8787. Change it if you ran the proxy with `--port`.
