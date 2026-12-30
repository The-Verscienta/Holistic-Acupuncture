# Kiln CMS — Acupuncture instance (overlay build)

The holistic-acupuncture site's Kiln CMS deployment, assembled from two parts,
mirroring the pattern established by
[The-Verscienta/verscienta-base](https://github.com/The-Verscienta/verscienta-base)'s
`kiln/`:

- **`upstream/`** — a git submodule pinning [The-Verscienta/kiln_cms](https://github.com/The-Verscienta/kiln_cms)
  at an exact commit. The kiln_cms repo is a **fully generic, reusable CMS** —
  it contains nothing acupuncture-specific.
- **The overlay** (this directory) — everything acupuncture-specific, laid on
  top at Docker build time:

| Path | Purpose |
| --- | --- |
| `projects/acupuncture/` | The acupuncture subproject: `Acupuncture.Catalog` Ash domain (condition, team member, testimonial, faq), the one-time Sanity import scripts. Extracted from kiln_cms (originally landed there in kiln_cms#439/#441; previously built in-tree via kiln_cms's `PROJECT=acupuncture`/`PROJECT=example` build arg until kiln_cms#1230 renamed that in-tree demo away from the business it was actually serving). |
| `projects/rankscore/` | The RankScore import plugin, copied from kiln_cms. See [RankScore import](#rankscore-import). |
| `config/project.exs` | Registers `Acupuncture.Catalog` and `Rankscore.Imports` in `ash_domains`/`content_domains`, and the plugins in `:plugins`. Upstream's `config/config.exs` imports it (when present) as its final step, so the catalog is wired into the admin, importer, GraphQL and JSON:API surfaces with zero core edits. |
| `config/project_deps.exs`, `config/project.lock` | The overlay's own Mix dependencies (kiln_cms #1967): currently [`kiln_cloudflare_images`](https://github.com/The-Verscienta/kiln_cloudflare_images), which sends new image uploads to Cloudflare Images. While `project_deps.exs` exists Mix locks into `project.lock` (core `mix.lock` + our deps) instead of `mix.lock`. See [Cloudflare Images](#cloudflare-images). |
| `priv/repo/migrations/`, `priv/resource_snapshots/` | Ash migrations + snapshots for the four acupuncture content types and RankScore's two tables. Kept downstream so upstream kiln_cms's own `priv/` has none of it; overlaid onto upstream's `priv/` at build time. |
| `priv/repo/acupuncture_field_definitions.exs`, `priv/repo/acupuncture_import.exs` | The one-time Sanity migration — see [`projects/acupuncture/README.md`](projects/acupuncture/README.md). |
| `Dockerfile` | Multi-stage release build: upstream sources + overlay. Mirrors upstream's own Dockerfile (same builder args, libvips runtime). Defaults to upstream's lean tree (`KILN_ML` unset); CI builds with `KILN_ML=1` for semantic search — see [Semantic search](#semantic-search). |

The running service is deployed by Coolify from the image this repo's CI
builds (see "Building & deploying" below) — Coolify no longer builds directly
from the kiln_cms repo's source.

## Why an overlay (and not a fork or vendored copy)

kiln_cms is the base for multiple projects and moves fast; copying its source
here would diverge within days. Kiln was designed for this split: `projects/`
is in its `elixirc_paths` but core config never registers any project domain,
and its stock Dockerfile doesn't ship `projects/` at all.

This also fixes a real incident: kiln_cms previously committed this overlay
in-tree as `projects/acupuncture` (a "worked example" that happened to double
as the actual production config, since no separate downstream repo existed
yet). kiln_cms#1230 renamed it to `projects/example` to remove an assumed
namespace collision with "a real downstream project" — except that project
didn't exist yet, so the rename broke this site's Coolify deploy outright.
Extracting the overlay here, the same way Verscienta's already is, removes
that coupling for good: kiln_cms stays business-agnostic, and this repo owns
its own build.

## Building & deploying

```bash
git submodule update --init          # once, or after a ref bump
docker build kiln/
```

Production deploys are automated by `.github/workflows/deploy-kiln.yml`: a
push to `main` touching `kiln/**` (or a manual `workflow_dispatch`) builds the
image, pushes it to `ghcr.io/<owner>/holistic-acupuncture-kiln`, and triggers
the Coolify webhook in the `COOLIFY_KILN_WEBHOOK_URL` secret. The build clones
the private `kiln/upstream` submodule via the `KILN_CMS_TOKEN` secret.

Kiln runs on Postgres (Coolify-managed, external to any compose stack). Pass
its connection string as `DATABASE_URL` on the Coolify resource. On boot the
release runs `bin/migrate` before starting.

## Running the import

In a release, use `rpc` (runs in the live, already-started node):

```bash
bin/kiln_cms rpc 'Code.eval_file("priv/repo/acupuncture_field_definitions.exs")'
bin/kiln_cms rpc 'Code.eval_file("priv/repo/acupuncture_import.exs", ["/path/to/kiln-export.json"])'
```

See [`projects/acupuncture/README.md`](projects/acupuncture/README.md) for
what each script does and the Sanity → Kiln field mapping.

## Cloudflare Images

New image uploads go to Cloudflare Images through the `kiln_cloudflare_images`
plugin (registered and selected as `:image_backend` in `config/project.exs`),
so they get `imagedelivery.net` URLs like the migrated library. It needs
three runtime env vars on the Coolify service — until all three are set the
backend reports itself unconfigured and uploads stay on local disk
(`/uploads/…`):

| Variable | |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | |
| `CLOUDFLARE_IMAGES_TOKEN` | API token with **Cloudflare Images: Edit** |
| `CLOUDFLARE_IMAGES_ACCOUNT_HASH` | `t5tnnNBoCpmnml-JZw7JMA` (the hash in the existing delivery URLs) |

Flexible variants must be on (Cloudflare dashboard → Images → Delivery), or
set `CLOUDFLARE_IMAGES_FLEXIBLE_VARIANTS=false`. **System → Image backend**
(`/editor/system/image-backend`) shows whether it's receiving uploads and
whether the token works. To hand the backend the migrated `imagedelivery.net`
rows so Kiln manages their variants/deletion too:

```bash
# In the running container (a release has no mix tasks; this is what
# `mix kiln.media.adopt_image_backend [--dry-run]` calls):
bin/kiln_cms rpc 'IO.inspect(KilnCMS.Media.Adoption.run(KilnCMS.Accounts.default_org_id(), dry_run?: true))'
bin/kiln_cms rpc 'IO.inspect(KilnCMS.Media.Adoption.run(KilnCMS.Accounts.default_org_id()))'
```

Images uploaded before the backend was configured stay on local disk; re-upload
one to move it.

## RankScore import

Imports new [RankScore](https://rankscore.co) articles as posts, checking every
15 minutes. The plugin's [README](projects/rankscore/README.md) covers how it
behaves and every setting. It does nothing until `RANKSCORE_API_KEY` is set.

`projects/rankscore/` is an unmodified copy of `projects/rankscore/` in
kiln_cms v1.19.0 (first added from kiln_cms#3536 and kiln_cms#3540), without `project.exs`
and with its `priv/` merged into ours. It matches the copy in the pinned
v1.19.0 exactly. Because it's a copy, moving the pin doesn't update it: see
[Bumping the pinned upstream](#bumping-the-pinned-upstream).

**To turn it on**, once an image that includes it is deployed:

1. In Kiln, create a user that is used for nothing else, with the **editor**
   role on this site. Posts are created as this user. Publishing needs an
   **admin**, unless the site lets editors publish. The site's byline comes
   from the post's `author_name` field instead, which the import leaves empty.
2. In RankScore, create an API key: **Integrations → API → Manage → Generate
   API key**. It is shown once.
3. Find the site's slug and the user's id:

   ```bash
   bin/kiln_cms rpc 'IO.inspect(KilnCMS.Accounts.default_org().slug)'
   bin/kiln_cms rpc 'IO.inspect(KilnCMS.Accounts.get_user_by_email!("SERVICE_ACCOUNT_EMAIL", authorize?: false).id)'
   ```

4. Set these on the Coolify service as runtime variables (untick "Available at
   Buildtime"), then restart:

   | Variable | |
   | --- | --- |
   | `RANKSCORE_API_KEY` | The key from step 2 |
   | `RANKSCORE_SITE` | The slug from step 3 |
   | `RANKSCORE_ACTOR_ID` | The id from step 3 |

Leave `RANKSCORE_PUBLISH` unset until you have checked a draft (the plugin's
README lists what to check). A published import goes live on the site like any
other post. The first sync records the articles RankScore already has and
imports none of them. If a setting is missing or wrong, the log says
`RankScore import is off:` and why.

Body images keep their original addresses, and Kiln's Content Security Policy
(CSP) blocks image hosts it doesn't know. In the editor and preview they show
as broken even when they work on the site, whose blog pages send no CSP. To
see them in Kiln, set `CSP_IMG_SRC` to the Cloudflare host plus theirs. It
**replaces** the default, so keep the first one:
`https://imagedelivery.net https://IMAGE_HOST`.

When you check a draft, also compare its images with the article in RankScore.
Before v1.14.0, a body image that shared its paragraph with text or with
another image was dropped. Since v1.14.0 (#2771) it is kept as a link to the
picture, labelled with its alt text.

## Semantic search

Enabled (`semantic: true` in `config/project.exs`) for the editor's
similar-content / near-duplicate / suggested-tag panels. Two halves, both
required:

- **`KILN_ML=1` build arg** — compiles in Bumblebee/Nx. Passed by
  `deploy-kiln.yml`; a bare `docker build kiln/` omits it.
- **`semantic: true`** — compile-time config in `config/project.exs` (there is
  no env var; setting `KILN_ML` on the Coolify resource does nothing).

EXLA is kept out of prod builds upstream, so embeddings run on
`Nx.BinaryBackend` (slow, CPU-only). They are computed by Oban jobs on save,
so this only delays the panels, never an editor save. The model downloads from
Hugging Face into `BUMBLEBEE_CACHE_DIR` (`/app/.cache/bumblebee`) on boot;
mount a Coolify volume there to avoid re-downloading on every deploy.

**Backfill** — once after first enabling, and again after changing the model.
New and edited content embeds itself; this covers everything that existed
before. The release has no `mix`, so this is `mix kiln.embed_all` inlined for
`rpc` (runs in the live node, where Oban is up):

```bash
bin/kiln_cms rpc '
alias KilnCMS.CMS
orgs = KilnCMS.Accounts.list_org_ids()
opts = fn org -> [authorize?: false, tenant: org, query: [select: [:id, :org_id]]] end

content =
  for {res, list} <- [{KilnCMS.CMS.Page, &CMS.list_pages!/1}, {KilnCMS.CMS.Post, &CMS.list_posts!/1}, {KilnCMS.CMS.Entry, &CMS.list_entries!/1}],
      org <- orgs, r <- list.(opts.(org)),
      do: KilnCMS.Search.EmbeddingWorker.new(%{"org_id" => r.org_id, "resource" => to_string(res), "id" => r.id})

tags =
  for org <- orgs, t <- CMS.list_tags!(opts.(org)),
      do: KilnCMS.Search.TagEmbeddingWorker.new(%{"org_id" => t.org_id, "tag_id" => t.id})

(content ++ tags) |> Enum.chunk_every(500) |> Enum.each(&Oban.insert_all/1)
IO.puts("Enqueued #{length(content)} content + #{length(tags)} tag embedding jobs")
'
```

Re-check it against `upstream/lib/mix/tasks/kiln.embed_all.ex` when bumping
the pinned upstream.

## Local development / running the tests

Assemble a working tree that mimics what the Dockerfile builds (upstream +
overlay), then run kiln's usual mix workflow. Needs **Elixir 1.20 / OTP 29**
(upstream pins 1.20.5 / OTP 29.2.1 in `upstream/.tool-versions` and declares
`elixir: "~> 1.20"`), so an older toolchain stops at `mix deps.get`:

```bash
./dev-assemble.sh /tmp/kiln-acupuncture   # copies upstream + overlays this dir
cd /tmp/kiln-acupuncture
mix deps.get
mix compile
```

## Bumping the pinned upstream

Pin to a release tag, not `main` — upstream's
[overlay contract](upstream/docs/overlay-contract.md) only covers tagged
minors. Read every `Upgrade notes` section between the old and new tag in
upstream's `CHANGELOG.md` (or the GitHub release) first.

1. `cd kiln/upstream && git fetch --tags && git checkout <new-tag>`
2. Diff the things the overlay duplicates against upstream:
   - `config/project.lock` — regenerate it after the bump (delete it, then
     `mix deps.get` in the builder stage and `docker cp` it out); it must be
     the new core `mix.lock` plus only our `project_deps.exs` entries.
   - `config/project.exs` — re-sync the `ash_domains` list with upstream
     `config/config.exs` (ours must be *core list + `Acupuncture.Catalog` + `Rankscore.Imports`*).
     `:plugins` and `:content_domains` replace the core list the same way.
   - `Dockerfile` — diff the builder and runtime stages against
     `upstream/Dockerfile` for changed build steps; the ARG pins (Elixir, OTP,
     Debian dates, `NODE_VERSION`) must match `upstream/.tool-versions`.
   - `projects/acupuncture/` — act on every **Breaking** entry too, not just
     the upgrade notes (1.0 removed the `published?:` option on
     `use KilnCMS.CMS.Content`; an unknown option warns now and errors in 2.0).
   - `projects/rankscore/` — diff it against `upstream/projects/rankscore/`
     (leaving out `project.exs` and `priv/`) and copy any changes. Copy any new
     migrations and snapshots from its `priv/` into `priv/` here, with their
     original names. Also check the two core APIs its README lists under
     "Upgrading Kiln". Update the commit noted in
     [RankScore import](#rankscore-import).
3. Regenerate the overlay's schema. A core minor may add columns to *our*
   tables (the `KilnCMS.CMS.Content` macro contributes attributes to every
   overlay resource, and the core's codegen can't see our `priv/`) — this is
   the failure mode that has taken production down before (`undefined_column`
   on the first content API request). In the assembled tree, or in the
   built image's `builder` stage:

   ```bash
   mix ash.codegen <migration_name>   # writes priv/repo/migrations + snapshots
   mix ash.codegen --check            # must then be clean
   mix kiln.plugins.doctor            # domains registered, no collisions
   ```

   Copy the new migration and snapshot files back into `kiln/priv/`. Only the
   acupuncture and `rankscore_*` tables should appear — a core table in the diff means
   `ash_domains` drifted (step 2).
4. Commit the submodule pointer together with the re-sync and the new
   migration in one commit; `deploy-kiln.yml` builds it on merge.

Without a local Elixir 1.20 toolchain, step 3's commands run inside the
image's builder stage:

```bash
docker build --target builder -t kiln-acu-builder kiln/
docker run --rm kiln-acu-builder mix ash.codegen --check
```
