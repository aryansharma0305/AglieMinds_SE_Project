# syntax=docker/dockerfile:1

# --- Build: compile TypeScript, keep only production node_modules ---
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# --- Runtime: Python 3.12 for the scoring worker + the Node binary for the server ---
FROM python:3.12-slim-bookworm AS runtime
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /app

# Worker venv at .venv so the default PYTHON_BIN (.venv/bin/python) works unchanged.
COPY worker/requirements.txt worker/requirements.txt
RUN python -m venv .venv && .venv/bin/pip install --no-cache-dir -r worker/requirements.txt

COPY package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY worker ./worker
COPY fixtures ./fixtures

RUN useradd --system --uid 10001 --no-create-home app && mkdir logs && chown app logs
USER app

ENV NODE_ENV=production \
    MCP_TRANSPORT=http \
    MCP_HTTP_HOST=127.0.0.1 \
    MCP_HTTP_PORT=4000

CMD ["node", "dist/index.js"]
