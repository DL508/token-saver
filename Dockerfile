# Token-Saver — tiny image for the token-optimization proxy and CLI.
# The compiled CLI is plain JavaScript that uses only Node built-ins, so the runtime stage
# ships dist/ with no node_modules at all.

# --- build stage: compile src/ to dist/ ---
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
RUN npm run build

# --- runtime stage: just Node + the compiled output ---
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
# Bind all interfaces so a published port reaches the proxy; the user maps it to localhost on the host.
ENV TOKEN_SAVER_HOST=0.0.0.0
ENV TOKEN_SAVER_PORT=8787
ENV TOKEN_SAVER_LEDGER=/data/token-saver-ledger.jsonl
WORKDIR /app
COPY --from=build /app/dist ./dist
# Minimal manifest so `node` and tooling see the module type and metadata.
COPY package.json ./
# Ledger lives on a volume so it survives container restarts; never contains prompts or keys.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8787
# Default to the proxy in save mode; override the args to run any token-saver command.
ENTRYPOINT ["node", "/app/dist/cli.js"]
CMD ["proxy"]
