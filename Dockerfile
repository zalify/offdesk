# Stage 1a: Build Vite Web frontend
# Note: Tauri Android remote-HTTPS mode and desktop OAuth login both navigate to
# the Hub origin, so the production Hub image continues serving the web bundle.
FROM node:22-slim AS frontend
ARG BUILD_ID
RUN corepack enable && corepack prepare pnpm@10.23.0 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/app/package.json packages/app/package.json
RUN pnpm install --frozen-lockfile
COPY packages/shared packages/shared
COPY packages/app packages/app
COPY scripts/stamp-build.mjs scripts/stamp-build.mjs
RUN pnpm build
# Stamp ?v=BUILD_ID through index.html AND every nested chunk reference —
# chunk filenames are not reliably content-addressed across builds while
# being served immutable, so unstamped nested refs pin clients to old code.
RUN node scripts/stamp-build.mjs packages/app/dist "${BUILD_ID:-$(date +%s)}"

# Stage 1b: Build Open Artifacts editor bundle independently so app/hub edits
# keep this layer 100% cached.
FROM node:22-slim AS open-artifacts
WORKDIR /app/vendor/open-artifacts
COPY vendor/open-artifacts ./
RUN npm ci --no-audit --no-fund && node scripts/build-editors.mjs

# Stage 2: Build Rust server
# Keep builder and runtime on the same Debian suite so the linked glibc
# version never drifts past what the runtime image provides.
FROM rust:1-slim-bookworm AS builder
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config libssl-dev clang lld && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates/ crates/
RUN --mount=type=cache,id=offdesk-prod-cargo-registry,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=offdesk-prod-cargo-target,target=/app/target,sharing=locked \
    RUSTFLAGS="-C linker=clang -C link-arg=-fuse-ld=lld" \
    cargo build --release --bin offdesk-hub \
    && mkdir -p /out \
    && cp target/release/offdesk-hub /out/offdesk-hub

# Stage 3: Production
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=builder /out/offdesk-hub /usr/local/bin/
COPY --from=frontend /app/packages/app/dist /app/web
COPY --from=open-artifacts /app/vendor/open-artifacts/dist/server /app/open-artifacts

# Verify the binary executes cleanly against this runtime image's glibc/libssl
# during the single cached build instead of running a duplicate uncached build.
RUN /usr/local/bin/offdesk-hub --help >/dev/null

ENV OFFDESK_STATIC_DIR=/app/web
ENV OFFDESK_OPEN_ARTIFACTS_DIR=/app/open-artifacts
ENV DATABASE_PATH=/app/data/offdesk.db
EXPOSE 4317

CMD ["offdesk-hub"]
