# The Node build and Debian runtime indexes share the same Bookworm layers per platform.
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
ARG RUNTIME_IMAGE=debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c
FROM ${NODE_IMAGE} AS workspace
WORKDIR /opt/vibeone
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/runner/package.json apps/runner/
COPY apps/deployer/package.json apps/deployer/
COPY packages/plugin-sdk/package.json packages/plugin-sdk/

# Build static assets natively even when creating a service for another architecture.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS frontend
WORKDIR /opt/vibeone
COPY --from=workspace /opt/vibeone/ ./
RUN npm ci --workspace=@vibeone/web --include-workspace-root --no-audit --no-fund
COPY apps/web/ apps/web/
COPY scripts/browser-notices.ts scripts/
COPY assets/brand/ assets/brand/
COPY packages/contracts/ packages/contracts/
COPY packages/plugin-sdk/src/ packages/plugin-sdk/src/
RUN npm run build --workspace=@vibeone/web

FROM workspace AS dependencies
RUN npm ci --workspace=@vibeone/server --omit=dev --ignore-scripts --no-audit --no-fund

# Copy only the official executable and entrypoint. No npm, npx, corepack or Yarn layers.
FROM ${RUNTIME_IMAGE} AS service
COPY --from=workspace /usr/local/bin/node /usr/local/bin/docker-entrypoint.sh /usr/local/bin/
RUN groupadd --gid 1000 node \
    && useradd --uid 1000 --gid node --create-home --shell /bin/bash node \
    && install -d -o node -g node /var/lib/vibeone \
    && node --version
WORKDIR /opt/vibeone
ENV NODE_ENV=production VIBEONE_BIND=0.0.0.0 VIBEONE_PORT=4318 VIBEONE_DATA_DIR=/var/lib/vibeone VIBEONE_CONFIG=/run/vibeone/project.json VIBEONE_SECRETS_DIR=/run/vibeone/secrets
COPY --from=dependencies /opt/vibeone/node_modules/ node_modules/
# npm may keep a second version under the server workspace.
COPY --from=dependencies /opt/vibeone/apps/server/ apps/server/
COPY --from=frontend /opt/vibeone/apps/web/dist/ apps/web/dist/
COPY package.json ./
COPY apps/server/ apps/server/
COPY packages/contracts/ packages/contracts/
COPY packages/plugin-sdk/src/ packages/plugin-sdk/src/
COPY scripts/instance.ts scripts/snapshot.ts scripts/instance-files.ts \
    scripts/connections.ts scripts/connection-changes.ts scripts/projects.ts scripts/project-setup.ts \
    scripts/identity.ts scripts/identity-setup.ts scripts/audit.ts scripts/audit-segment.ts \
    scripts/claim-job.ts scripts/claim-storage.ts scripts/support*.ts scripts/
USER 1000:1000
ENTRYPOINT ["docker-entrypoint.sh"]
EXPOSE 4318
HEALTHCHECK --interval=20s --timeout=5s --start-period=8s CMD ["node","-e","fetch('http://127.0.0.1:4318/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","--experimental-strip-types","apps/server/main.ts"]
