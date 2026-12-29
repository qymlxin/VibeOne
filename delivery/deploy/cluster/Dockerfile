# Build each toolchain natively. Only the Go executable is target-dependent.
FROM --platform=$BUILDPLATFORM golang:1.26.12-bookworm@sha256:d82c8c8dab5c865232fec0667bc1d1e7796800739ec1cac0c9ba88dd744adeb0 AS api
WORKDIR /src
ENV GOTOOLCHAIN=local
COPY services/delivery/go.mod services/delivery/go.sum ./
RUN go mod download && go mod verify
COPY services/delivery/cmd/ cmd/
COPY services/delivery/internal/ internal/
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" \
    go build -mod=readonly -trimpath -buildvcs=false -o /vibeone ./cmd/vibeone

FROM --platform=$BUILDPLATFORM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS js
FROM --platform=$BUILDPLATFORM rust:1.97.1-slim-bookworm@sha256:2775a09d208ff0d7c1f50490c45b62db929e87ba1dcbc3f2132ac71a704bcdd3 AS client
COPY --from=js /usr/local/ /usr/local/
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
COPY packages/contracts/ packages/contracts/
COPY packages/plugin-sdk/src/ packages/plugin-sdk/src/
COPY assets/brand/ assets/brand/
RUN node --experimental-strip-types apps/web/cluster/build.mjs \
    && test -s apps/web/cluster/dist/index.html \
    && test -s apps/web/cluster/dist/THIRD_PARTY_NOTICES.json \
    && test -s apps/web/cluster/dist/assets/*.wasm

# Optional separate export. Operator approval precedes catalog staging.
FROM scratch AS plugins
COPY examples/cluster-plugins/ /

FROM scratch
COPY --from=api /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=api /vibeone /vibeone
COPY --from=client /src/apps/web/cluster/dist/ /web/
ENV VIBEONE_WEB=/web VIBEONE_LISTEN=:4318 VIBEONE_CONFIG=/config/config.json
USER 65532:65532
EXPOSE 4318
ENTRYPOINT ["/vibeone"]
CMD ["serve"]
