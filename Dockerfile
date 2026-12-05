FROM node:24-bookworm-slim AS web
WORKDIR /app
RUN npm install --global pnpm@10
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM rust:bookworm AS api
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY server/Cargo.toml server/Cargo.toml
COPY server/src server/src
RUN cargo build --release --locked --bin xrserver

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* && useradd --system --create-home xr
WORKDIR /app
COPY --from=api /app/target/release/xrserver /usr/local/bin/xrserver
COPY --from=web /app/dist ./dist
RUN mkdir /data && chown xr /data
USER xr
ENV STATIC_DIR=/app/dist CONTENT_DIR=/data/content DATABASE_URL=sqlite:/data/xr.db?mode=rwc PORT=3001
EXPOSE 3001
CMD ["xrserver"]
