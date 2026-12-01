# ---- wasm: the Rust compiler built for the browser (scripts/build-wasm.sh) ----
FROM rust:1-bookworm AS wasm
WORKDIR /src
COPY scripts/build-wasm.sh scripts/
COPY wasm/ wasm/
COPY typed-python-compiler/ typed-python-compiler/
RUN scripts/build-wasm.sh

# ---- build: SvelteKit static site ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
COPY --from=wasm /src/static/wasm static/wasm
RUN npm run build

# ---- serve: plain nginx ----
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/build /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1/healthz >/dev/null || exit 1
