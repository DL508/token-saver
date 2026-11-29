# Gemini and Amazon Bedrock through Token-Saver

Start Token-Saver first (`npm run proxy`, default port 8787).

## Gemini (generateContent API)

Point any client that lets you set the Gemini base URL at `http://127.0.0.1:8787`. Token-Saver forwards
`/v1beta/models/{model}:generateContent` and `:streamGenerateContent` (with or without `alt=sse`) to
`https://generativelanguage.googleapis.com` (override with `TOKEN_SAVER_GEMINI_UPSTREAM`). Your
`x-goog-api-key` header or `?key=` parameter passes through unchanged.

```sh
curl -s "http://127.0.0.1:8787/v1beta/models/gemini-3.8-flash:generateContent" \
  -H "x-goog-api-key: $GEMINI_API_KEY" -H "content-type: application/json" \
  -d '{"contents":[{"role":"user","parts":[{"text":"hello"}]}]}'
```

Gemini caching is implicit and best-effort: Token-Saver keeps your system instruction byte-identical and
front-loaded (the two things Google says raise the hit rate). The Interactions API is not analyzed.

## Amazon Bedrock (Converse API) — Bedrock API keys only

A SigV4 signature covers the request's host and body, so **SigV4-signed requests cannot pass through
any proxy**. Use a Bedrock API key (`Authorization: Bearer …`):

```sh
export AWS_BEARER_TOKEN_BEDROCK=…            # your Bedrock API key
export AWS_REGION=us-east-1                   # Token-Saver forwards to bedrock-runtime.<region>.amazonaws.com
curl -s "http://127.0.0.1:8787/model/us.anthropic.claude-sonnet-5-5/converse" \
  -H "authorization: Bearer $AWS_BEARER_TOKEN_BEDROCK" -H "content-type: application/json" \
  -d '{"messages":[{"role":"user","content":[{"text":"hello"}]}]}'
```

Clients that accept a Bedrock API key and a custom base URL (for example the Vercel AI SDK's
Bedrock provider, via its `apiKey` and `baseURL` options) can point at `http://127.0.0.1:8787`.
Override the upstream with `TOKEN_SAVER_BEDROCK_UPSTREAM`. `converse` and `converse-stream` are analyzed;
`invoke`/`invoke-with-response-stream` are forwarded without analysis.
