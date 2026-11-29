import type { MessagesRequest } from "../src/core/prefix.ts";

export const AGENT_PROMPT = "You are the code-quality reviewer.\n" + "Rule: flag only concrete, exploitable or measurable problems.\n".repeat(300);

export function tools() {
  return [
    { name: "read", description: "Read a file", input_schema: { type: "object", properties: { path: { type: "string" } } } },
    { name: "grep", description: "Search files", input_schema: { type: "object", properties: { pattern: { type: "string" } } } },
  ];
}

/** How OpenCode v1 built the first request: shared prompt + env in ONE block, breakpoint at its end. */
export function v1Request(repo: string, date: string, model = "claude-sonnet-5-5"): MessagesRequest {
  return {
    model,
    max_tokens: 4096,
    tools: tools(),
    system: [
      {
        type: "text",
        text: `${AGENT_PROMPT}\n<!-- token-saver:stable-end -->\nWorking directory: /builds/${repo}\nToday's date is ${date}`,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [{ role: "user", content: `Review merge request for ${repo}` }],
  };
}
