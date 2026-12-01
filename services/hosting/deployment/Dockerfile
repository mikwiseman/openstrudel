# linux/amd64 manifest verified from the official Node image on 2026-10-04.
FROM node:24.22.1-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205 AS commonbase
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssh-client openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# A real sshd parser is required by the hardening regression tests only.
FROM commonbase AS verified
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssh-server age \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /run/sshd
COPY --chown=node:node package.json ./
COPY --chown=node:node src/ ./src/
COPY --chown=node:node public/ ./public/
COPY --chown=node:node scripts/ ./scripts/
COPY --chown=node:node tests/ ./tests/
RUN node --test --test-concurrency=2 tests/*.test.mjs

FROM commonbase AS runtime
COPY --from=verified --chown=node:node /app/package.json ./
COPY --from=verified --chown=node:node /app/src/ ./src/
COPY --from=verified --chown=node:node /app/public/ ./public/
COPY --from=verified --chown=node:node /app/scripts/ ./scripts/
RUN test ! -e /usr/sbin/sshd \
    && mkdir -p /var/lib/wai-vds \
    && chown node:node /var/lib/wai-vds
ENV NODE_ENV=production
USER 1000:1000
RUN node --input-type=module -e "await import('./src/service.mjs'); const fs = await import('node:fs/promises'); await fs.readFile('./src/main.mjs'); await fs.readFile('./public/index.html'); await fs.readFile('./scripts/preflight.mjs');"
EXPOSE 4781
CMD ["node", "src/main.mjs"]
