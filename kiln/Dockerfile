# The holistic-acupuncture site's KilnCMS instance: upstream kiln_cms (pinned
# via the `kiln/upstream` git submodule) + the `projects/acupuncture`
# subproject + `config/project.exs` overlaid at build time.
#
# Build context is the `kiln/` directory:
#   docker build kiln/
#
# The overlay keeps the kiln_cms repo 100% project-agnostic (mirrors the
# pattern in The-Verscienta/verscienta-base's `kiln/`). Bump the pinned
# upstream by updating the submodule, re-syncing config/project.exs's
# ash_domains list against upstream's config/config.exs, and rebuilding.
#
# Unlike the Verscienta overlay, this one needs none of upstream's optional
# heavy machinery (semantic search / EXLA) — the four content types compile
# in one pass, so this Dockerfile stays a straight COPY-and-compile over
# upstream's own stages. Since kiln_cms v0.9.0 the ML stack is opt-in
# (`KILN_ML=1`, #1321). This Dockerfile defaults it OFF to match upstream, but
# the deploy-kiln workflow passes `--build-arg KILN_ML=1` because semantic
# search is enabled in config/project.exs. A local `docker build kiln/` without
# the arg produces a lean image that boots with semantic search inert. Diff against `upstream/Dockerfile`
# when bumping the pinned ref; these ARGs are expected to match it exactly
# (same hexpm/elixir tag pieces).
ARG ELIXIR_VERSION=1.20.5
ARG OTP_VERSION=29.2.1
# Builder on trixie, the runner's suite, since kiln_cms v1.16.0 (#3817): OTP's
# crypto NIF decides at compile time what it supports, and built against
# bookworm's OpenSSL 3.0 it offers no post-quantum key exchange even on the
# trixie runner. The runner stage asserts this below.
ARG DEBIAN_VERSION=trixie-20261218-slim
# Node builds the assets. Since kiln_cms v1.2.0 upstream copies the binary from
# the official node image instead of Debian's `apt install nodejs`; the `node`
# stage's codename must match the builder's (trixie).
ARG NODE_VERSION=22.23.5
# The dated tag is only the base; the runner's `apt-get upgrade` below is what
# keeps shipped packages current (kiln_cms v1.6, see upstream/Dockerfile).
ARG RUNNER_DEBIAN_VERSION=trixie-20261218-slim

ARG BUILDER_IMAGE="hexpm/elixir:${ELIXIR_VERSION}-erlang-${OTP_VERSION}-debian-${DEBIAN_VERSION}"
ARG RUNNER_IMAGE="debian:${RUNNER_DEBIAN_VERSION}"

FROM node:${NODE_VERSION}-trixie-slim AS node

# ---- rclone: the in-app backup's off-site copy (kiln_cms v1.9, #2482) ----
# Mirrors upstream/Dockerfile's `rclone` stage exactly: upstream's release zip,
# pinned and SHA-256 verified (see that file for how to bump the digests).
# With BACKUP_RCLONE_REMOTE set, an image without rclone fails every in-app
# backup. ARGs are KILN_-prefixed because rclone reads RCLONE_* env as flags.
FROM debian:${RUNNER_DEBIAN_VERSION} AS rclone
ARG TARGETARCH
ARG KILN_RCLONE_VERSION=1.76.0
ARG KILN_RCLONE_SHA256_AMD64=b00f00b3266c3764413afe599d3ec316f6f43b3e0ea8a0bc1d186d2133e46df7
ARG KILN_RCLONE_SHA256_ARM64=ee169016675e23a69d77240565133ff7dbc9b33d16fa8f7053d4af39f1eaeb78
RUN set -eu; \
  arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
  case "$arch" in \
    amd64) sha="$KILN_RCLONE_SHA256_AMD64" ;; \
    arm64) sha="$KILN_RCLONE_SHA256_ARM64" ;; \
    *) echo "no pinned rclone for architecture $arch" >&2; exit 1 ;; \
  esac; \
  apt-get update -y \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip \
  && curl -fsSLo /tmp/rclone.zip \
     "https://downloads.rclone.org/v${KILN_RCLONE_VERSION}/rclone-v${KILN_RCLONE_VERSION}-linux-${arch}.zip" \
  && echo "${sha}  /tmp/rclone.zip" | sha256sum -c - \
  && unzip -j /tmp/rclone.zip "rclone-v${KILN_RCLONE_VERSION}-linux-${arch}/rclone" -d /usr/local/bin \
  && chmod 0755 /usr/local/bin/rclone \
  && /usr/local/bin/rclone version

# ---- Build stage ----
FROM ${BUILDER_IMAGE} AS builder

RUN apt-get update -y \
  && apt-get install -y build-essential git libvips-dev \
  && apt-get clean && rm -f /var/lib/apt/lists/*_*

# npm's bin is a symlink in the node image, which COPY would flatten, so it is
# relinked here (same as upstream/Dockerfile).
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && node --version && npm --version

WORKDIR /app

# Lift `:httpc`'s response-header limit for the build only (kiln_cms v1.5.1,
# #2062). OTP 29.1.1's `:httpc` caps response headers at 10240 bytes, and
# GitHub's release-download redirects now send ~10.7 KB, so tailwind and the
# precompiled NIFs (y_ex, lazy_html, vix) fail with `header_too_long`. The
# escript rebuilds `httpc` with the default set to `nolimit`; the stock beam
# is restored before `mix release` below. See upstream/Dockerfile.
COPY upstream/rel/docker/httpc_header_limit.escript /opt/httpc_header_limit.escript
RUN set -eu; \
  beam="$(erl -noshell -eval 'io:format("~s", [code:which(httpc)]), halt().')"; \
  mkdir -p /opt/httpc-stock && cp "$beam" /opt/httpc-stock/httpc.beam; \
  escript /opt/httpc_header_limit.escript

# Retry a release-asset download that failed (kiln_cms v1.10.0, #2462):
# tailwind's/esbuild's binaries and the ML stack's precompiled NIFs come from
# GitHub's release CDN, whose 504s used to fail the image build. The wrapper
# re-runs a step after 15, 30, 60 and 120 s, only when its output carries a
# download error. Mirrors upstream/Dockerfile; removed with the httpc patch.
COPY upstream/rel/docker/retry_download.sh /opt/retry_download.sh

RUN mix local.hex --force && mix local.rebar --force

ENV MIX_ENV="prod"

# The ML stack (Bumblebee/Nx/EXLA) is opt-in upstream (#1321): empty leaves
# it out of the dep tree entirely. See the header comment.
ARG KILN_ML=""
ENV KILN_ML=${KILN_ML}

COPY upstream/mix.exs upstream/mix.lock ./
# upstream mix.exs requires config/ml_flag.exs (which requires
# strict_test_flag.exs) to decide its dep list, and config/project_deps_hook.exs
# (v1.4.0, #1967) to append the overlay's own dependencies, so all three must
# be in place before the first `mix` command that loads the project.
COPY upstream/config/ml_flag.exs upstream/config/strict_test_flag.exs \
  upstream/config/project_deps_hook.exs config/
# The overlay's dependency list (kiln_cloudflare_images) and its lock. While
# project_deps.exs exists Mix locks into config/project.lock, not mix.lock.
# The bracket glob keeps the lock optional so a fresh pin can generate it.
COPY config/project_deps.exs config/project.loc[k] config/
# The plugin SDK is a `path:` dependency of the core (#1909), so deps.get
# needs its source (upstream's Dockerfile copies just the package too).
COPY upstream/sdk/kiln_plugin sdk/kiln_plugin
# `--check-locked`: the image is built from the lock it was given, never from
# versions resolved during the build (#3910). An overlay that lists its own
# dependencies but ships no lock for them has none to hold to: mix.exs seeds
# `config/project.lock` from `mix.lock` as it loads, and this step adds the
# overlay's entries. So that one case resolves, as it always has. Commit
# `config/project.lock` to pin it. The test runs before `mix` does, because
# loading mix.exs is what creates the file.
RUN if [ -f config/project_deps.exs ] && [ ! -f config/project.lock ]; then \
  echo "config/project.lock is missing: resolving the overlay's dependencies now"; \
  mix deps.get --only $MIX_ENV; \
  else \
  mix deps.get --only $MIX_ENV --check-locked; \
  fi

COPY upstream/config/config.exs upstream/config/${MIX_ENV}.exs config/

# The retry wrapper's knobs as build args (upstream v1.16.0, #2805):
#   --build-arg KILN_FETCH_ATTEMPTS=3   attempts in all (default 5)
#   --build-arg KILN_FETCH_BACKOFF=10   first wait in seconds, doubling (default 15)
# Unset by default so the script's own defaults apply. Declared after
# everything that doesn't run the wrapper, so changing them rebuilds less.
ARG KILN_FETCH_ATTEMPTS
ARG KILN_FETCH_BACKOFF
# Same split as upstream/Dockerfile: when the ML/Nx stack is in the tree it
# compiles in its own BEAM (freed on exit) before the rest, capping peak build
# RAM. See that file for the full rationale — nothing here changes it, so keep
# the two lists synced. Guarded because `mix deps.compile <name>` on an absent
# dep is an error, and without KILN_ML the stack is absent.
RUN if [ -d deps/bumblebee ]; then \
  ERL_FLAGS="+S 2:2" sh /opt/retry_download.sh mix deps.compile \
  complex nx nx_image nx_signal polaris axon safetensors unpickler \
  rustler_precompiled unzip tokenizers bumblebee; \
  fi
# OTP 29 deprecation warnings in third-party Erlang deps (yamerl, gproc,
# gen_smtp, chatterbox) — same suppression as upstream/Dockerfile (v1.6+).
RUN ERL_FLAGS="+S 2:2" \
  ERL_COMPILER_OPTIONS='[nowarn_deprecated_catch,nowarn_export_var_subexpr,{nowarn_deprecated_function,[{lists,zf,2}]}]' \
  sh /opt/retry_download.sh mix deps.compile

# Fetch the tailwind and esbuild binaries in their own retried, cached step
# rather than inside `mix assets.deploy` (upstream v1.10.0, #2462).
RUN sh /opt/retry_download.sh mix tailwind.install --if-missing \
  && sh /opt/retry_download.sh mix esbuild.install --if-missing

COPY upstream/priv priv
COPY upstream/lib lib
COPY upstream/assets assets

# Overlay the acupuncture and rankscore subprojects on top of upstream,
# unconditionally (no PROJECT build arg: this repo always builds both). Order
# matters:
# upstream's priv/ must land first so these additive COPYs don't get
# clobbered by it.
#
#   config/project.exs   — registers both domains (must precede
#                           `mix compile`: ash_domains/content_domains are
#                           read at compile time).
#   priv/repo/migrations/, priv/resource_snapshots/repo/ — distinct
#                           filenames from upstream's own, so nothing there
#                           is overwritten.
#   projects/acupuncture, projects/rankscore — a compiled source path (see
#                           upstream mix.exs elixirc_paths).
COPY config/project.exs config/project.exs
COPY priv/repo/migrations/ priv/repo/migrations/
COPY priv/resource_snapshots/repo/ priv/resource_snapshots/repo/
COPY projects/acupuncture projects/acupuncture
COPY projects/rankscore projects/rankscore

# Install JS dependencies (TipTap, etc.) before bundling.
RUN npm --prefix assets ci --no-update-notifier --no-fund

# Compile first so Phoenix generates the colocated JS/CSS manifest that
# assets/css/app.css and assets/js/app.js import; otherwise tailwind/esbuild
# can't resolve it. Same 2-scheduler cap as upstream (Ash resources are
# memory-heavy, and this pass now also expands the four acupuncture
# resources' KilnCMS.CMS.Content macros).
RUN ERL_FLAGS="+S 2:2" mix compile --long-compilation-threshold 600
RUN mix assets.deploy

# `config/runtime/` holds the per-concern fragments runtime.exs imports
# (#1322). Both halves are required: this puts them in the build context, and
# the `:steps` hook in upstream mix.exs copies them next to runtime.exs inside
# the assembled release. Drop either and the image builds and fails on boot.
COPY upstream/config/runtime.exs config/
COPY upstream/config/runtime config/runtime
COPY upstream/rel rel

# Package application source so Sentry can show code context around stack
# frames in error reports. Must run after `lib` is present and before the
# release is assembled.
RUN mix sentry.package_source_code

# Put back the stock `httpc` patched in above: nothing downloads from here
# on, and the release copies OTP's apps into the image. The download retry
# wrapper goes with it, for the same reason.
RUN set -eu; \
  beam="$(erl -noshell -eval 'io:format("~s", [code:which(httpc)]), halt().')"; \
  cp /opt/httpc-stock/httpc.beam "$beam"; \
  rm -rf /opt/httpc-stock /opt/httpc_header_limit.escript /opt/retry_download.sh

RUN mix release

# Assert the overlay actually shipped. `mix release` embeds only modules
# recorded in the compile manifest; a beam present on disk without a
# manifest entry is pruned as an orphan, and the embedded-mode release then
# boots fine until the first request touching a core OR acupuncture route
# raises UndefinedFunctionError. Build-time probes can't catch this (they run
# with lazy code loading), so check what actually ships: the assembled
# release's .app :modules list.
RUN elixir -e ' \
  app = \
    Path.wildcard("_build/prod/rel/kiln_cms/lib/kiln_cms-*/ebin/kiln_cms.app") \
    |> List.first() || raise("release .app not found"); \
  {:ok, [{:application, :kiln_cms, props}]} = :file.consult(String.to_charlist(app)); \
  mods = Keyword.get(props, :modules, []); \
  for m <- [ \
    KilnCMSWeb.AshJsonApiRouter, \
    KilnCMSWeb.GraphqlSchema, \
    Acupuncture.Catalog, \
    Acupuncture.Catalog.Condition, \
    Rankscore.Plugin, \
    Rankscore.Imports \
  ], m not in mods do \
    raise("#{inspect(m)} missing from release .app :modules — the release would 500 on its API surface") \
  end; \
  IO.puts("release wiring verified: API routers + acupuncture + rankscore overlays present in .app :modules")'

# ---- Runtime stage ----
FROM ${RUNNER_IMAGE} AS runner

# See upstream/Dockerfile for the full rationale behind every package here
# (curl for the HEALTHCHECK, postgresql-client-18 — at least the server major —
# for pg_dump/pg_restore, qpdf for PDF metadata stripping, the trixie package
# renames). This runtime stage mirrors it exactly; diff on every pin bump.
# `apt-get upgrade` first: the base image's own packages are as old as its
# dated tag, and installing new packages does not move them (upstream v1.6).
RUN apt-get update -y \
  && apt-get upgrade -y --no-install-recommends \
  && apt-get install -y --no-install-recommends \
     libstdc++6 openssl libncurses6 locales ca-certificates libvips42t64 curl gnupg qpdf \
  && apt-get clean && rm -f /var/lib/apt/lists/*_*

SHELL ["/bin/bash", "-o", "pipefail", "-c"]
RUN curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
     | gpg --dearmor -o /usr/share/keyrings/postgresql.gpg \
  && echo "deb [signed-by=/usr/share/keyrings/postgresql.gpg] https://apt.postgresql.org/pub/repos/apt trixie-pgdg main" \
     > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update -y \
  && apt-get install -y --no-install-recommends postgresql-client-18 \
  && apt-get purge -y gnupg && apt-get autoremove -y \
  && apt-get clean && rm -f /var/lib/apt/lists/*_*
SHELL ["/bin/sh", "-c"]

# Pinned and checksum-verified in the `rclone` stage above (#2482).
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone

RUN sed -i '/en_US.UTF-8/s/^# //g' /etc/locale.gen && locale-gen
ENV LANG=en_US.UTF-8 LANGUAGE=en_US:en LC_ALL=en_US.UTF-8

# Block libvips' unfuzzed (untrusted) loaders from the moment libvips starts
# (mirrors upstream v1.15.1). KilnCMS.Application also blocks them at boot;
# this covers anything that opens an image before the application starts.
ENV VIPS_BLOCK_UNTRUSTED=1

WORKDIR /app
# /var/backups/kiln is the default BACKUP_DIR (upstream config/runtime.exs);
# owning it here means a fresh named volume mounted there inherits `nobody`
# and the in-app Backups page can write without a manual chown. /app/media is
# the KILN_MEDIA_ROOT upstream's one-click templates mount (v1.0, #1529),
# owned for the same reason; unset, media stays in priv/uploads.
RUN mkdir -p /var/backups/kiln /app/media && chown nobody /app /var/backups/kiln /app/media

ENV MIX_ENV="prod"

# Bumblebee downloads the embedding model from Hugging Face on first boot and
# caches it under $HOME/.cache by default — but the release runs as `nobody`,
# whose home (/nonexistent) is unwritable, and the failed download crashes the
# serving at supervisor start. Point it inside /app (owned by nobody, above).
# Mount a volume here in Coolify to skip the ~130 MB re-download per deploy.
ENV BUMBLEBEE_CACHE_DIR=/app/.cache/bumblebee

COPY --from=builder --chown=nobody:root /app/_build/${MIX_ENV}/rel/kiln_cms ./

# Assert the shipped release offers post-quantum key exchange (upstream
# v1.16.0, #3817): ML-KEM in `:crypto`, hybrid `x25519mlkem768` among `:ssl`'s
# default groups and `mlkem768x25519-sha256` among `:ssh`'s default key
# exchanges. And ML-DSA-65 in `:crypto` (v1.18.1, #4002). Run with the release's
# own ERTS against this stage's libssl.
# Mirrors upstream/Dockerfile exactly; a harmless `ESOCK WARNING` about
# `libsctp.so.1` may be logged.
RUN set -eu; \
  boot="$(ls /app/releases/*/start_clean.boot)"; \
  /app/erts-*/bin/erl -noshell -boot "${boot%.boot}" -boot_var RELEASE_LIB /app/lib \
    -pa /app/lib/*/ebin -eval ' \
      Kems = proplists:get_value(kems, crypto:supports(), []), \
      Tls = lists:member(x25519mlkem768, ssl:groups(default)), \
      Ssh = lists:member('"'"'mlkem768x25519-sha256'"'"', \
                         proplists:get_value(kex, ssh:default_algorithms(), [])), \
      Dsa = lists:member(mldsa65, proplists:get_value(public_keys, crypto:supports(), [])), \
      [{_, _, OpenSSL} | _] = crypto:info_lib(), \
      case {lists:member(mlkem768, Kems), Tls, Ssh, Dsa} of \
        {true, true, true, true} -> \
          io:format("post-quantum key exchange verified on ~s; ML-DSA-65 available~n", \
            [OpenSSL]), \
          halt(0); \
        Missing -> \
          io:format(standard_error, \
            "post-quantum support missing on ~s: " \
            "{ml_kem, hybrid_tls, hybrid_ssh, ml_dsa_65} = ~p~n", \
            [OpenSSL, Missing]), \
          halt(1) \
      end.'

# Assert the upgrade policy's command runs in this release with nothing: no
# environment, so no DATABASE_URL, SECRET_KEY_BASE or TOKEN_SIGNING_SECRET
# (ADR 0121). An updater runs `bin/upgrade-policy` from the image a site
# already runs, with no network and none of the site's secrets, and the
# release that ships it is the oldest one an updater can start from. So a
# command that only works beside a configured node must fail the build, not
# the first upgrade. The input ships with the release
# (`rel/overlays/share/upgrade-policy/selftest.json`): a button press between
# two versions of a repository that does not exist, to which the answer is
# `apply` and exit 0. Its certificates are signed by a throwaway key; the
# policy reads claims and verifies no signature, which is the updater's job.
# The answer must also be the whole of standard output, one JSON object: the
# `ESOCK WARNING` the step above prints there goes to standard error here.
RUN set -eu; \
  answer="$(env -i /app/bin/upgrade-policy decide < /app/share/upgrade-policy/selftest.json)"; \
  case "$answer" in \
    '{'*'"decision":"apply"'*'}') echo "upgrade policy command verified: $answer" ;; \
    *) echo "bin/upgrade-policy did not apply its self-test input: $answer" >&2; exit 1 ;; \
  esac

# Build stamp — what Kiln.Version and the admin /editor/system page report
# about the running image. Both optional. The SHA is THIS repo's (the
# overlay commit) — the pinned kiln_cms ref is a property of that commit, not
# something this image reports separately.
#
#   docker build --build-arg GIT_SHA="$(git rev-parse HEAD)" \
#                --build-arg BUILD_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)" kiln/
ARG GIT_SHA=""
ARG BUILD_DATE=""
ENV KILN_GIT_SHA=${GIT_SHA}
ENV KILN_BUILD_DATE=${BUILD_DATE}

LABEL org.opencontainers.image.title="Holistic Acupuncture Kiln" \
      org.opencontainers.image.source="https://github.com/The-Verscienta/Holistic-Acupuncture" \
      org.opencontainers.image.revision=${GIT_SHA} \
      org.opencontainers.image.created=${BUILD_DATE}

USER nobody

# Probes `/live` (serving, no DB check), NOT `/up` (DB-coupled 503) — see
# upstream/Dockerfile's HEALTHCHECK comment for why: this healthcheck
# triggers restarts, and restarting on a DB outage this container can't fix
# only restart-storms the replicas. Keep in sync with upstream.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-4000}/live" || exit 1

# Run pending migrations before starting (see upstream/Dockerfile rationale:
# Coolify's pre-deployment hook only runs in an already-running container, so
# this makes migrations unconditional on every boot; Ecto.Migrator's
# advisory lock keeps this safe if this ever scales beyond one replica).
CMD ["/bin/sh", "-c", "/app/bin/migrate && /app/bin/server"]
