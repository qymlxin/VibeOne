FROM --platform=$BUILDPLATFORM golang:1.26.12-bookworm@sha256:d82c8c8dab5c865232fec0667bc1d1e7796800739ec1cac0c9ba88dd744adeb0 AS host
WORKDIR /src
ENV GOTOOLCHAIN=local
COPY services/chat/go.mod services/chat/go.sum ./
RUN go mod download && go mod verify
COPY services/chat/cmd/ cmd/
COPY services/chat/internal/ internal/
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" \
    go build -trimpath -buildvcs=false -mod=readonly -o /chat-host ./cmd/chat-host

FROM --platform=$BUILDPLATFORM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS node
FROM --platform=$BUILDPLATFORM rust:1.97.1-slim-bookworm@sha256:2775a09d208ff0d7c1f50490c45b62db929e87ba1dcbc3f2132ac71a704bcdd3 AS web
COPY --from=node /usr/local/ /usr/local/
RUN rustup target add wasm32-unknown-unknown
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/deployer/package.json apps/deployer/
COPY apps/runner/package.json apps/runner/
COPY apps/web/package.json apps/web/
COPY packages/plugin-sdk/package.json packages/plugin-sdk/
RUN npm ci --workspace=@vibeone/web --include-workspace-root --ignore-scripts --no-fund --no-audit
COPY crates/client-core/ crates/client-core/
COPY apps/web/ apps/web/
COPY scripts/browser-notices.ts scripts/
COPY packages/chat-presets/teams.json packages/chat-presets/
COPY packages/plugin-sdk/src/ packages/plugin-sdk/src/
COPY assets/brand/ assets/brand/
RUN npm run build:chat \
    && test -s apps/web/chat/dist/index.html \
    && test -s apps/web/chat/dist/assets/*.wasm \
    && test -s apps/web/chat/dist/THIRD_PARTY_NOTICES.json \
    && node -e "const c=require('./apps/web/chat/dist/assets/apps/catalog.json');if(c.project!==null||c.apps.length)throw Error('Expected empty App catalog')"

FROM scratch
COPY --from=host /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=host /chat-host /chat-host
COPY --from=web /src/apps/web/chat/dist/ /web/
ENV CHAT_WEB=/web CHAT_CONFIG=/config/project.json CHAT_LISTEN=:4320
USER 65532:65532
EXPOSE 4320
ENTRYPOINT ["/chat-host"]
