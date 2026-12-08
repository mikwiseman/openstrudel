# Personal Project Platform (Dual Dev + Prod)

An evolution of the BBF Hackathon infrastructure tailored for personal and team projects managed from OpenStrudel.

## How it works

- **Zero per-app reverse-proxy config**: `Caddyfile` routes `https://<slug>.<domain>` to container `<slug>:8080` (production) and `https://<slug>-dev.<domain>` to `<slug>-dev:8080` (isolated dev preview).
- **Two-stage safe promotion**:
  1. `app-deploy <slug> dev <owner/repo> pr:<N>` builds and healthchecks the PR in `<slug>-dev` against isolated `/srv/apps/<slug>/dev/data`. Production never goes down during review.
  2. OpenStrudel displays the diff summary, checks, and live preview link in a Ship Card across the app and Telegram.
  3. On approval, `app-deploy <slug> prod <owner/repo> <sha>` snapshots `/srv/apps/<slug>/prod/data` to `data.before/`, tags the previous image `:prev`, starts the new container, verifies `GET /`, and automatically restores `:prev` + `data.before/` if health checks fail.
- **One-tap rollback**: `app-deploy <slug> rollback <owner/repo>` restores `:prev` and `data.before/` immediately and verifies `GET /`.
- **Container contract**: `Dockerfile` (or static `index.html`, wrapped in `caddy:2-alpine`), listens on `PORT=8080`, stores persistent state in `DATA_DIR=/data`, responds HTTP 1xx-4xx on `GET /`.

## Host setup

```sh
sudo install -m 0755 deploy/project-platform/app-deploy /usr/local/bin/app-deploy
sudo mkdir -p /srv/apps/locks /srv/apps/status
```

Grant the scoped deploy SSH user passwordless sudo strictly for `/usr/local/bin/app-deploy` and register projects in OpenStrudel's `apps.registry.v1` with target kind `container_host`.
