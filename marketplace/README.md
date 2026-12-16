# Plugin-market staging

Staged entry for the [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)
catalog: [`osman3n__dsh-plan-graph.yml`](osman3n__dsh-plan-graph.yml). **Nothing here has been
submitted or published yet.**

## Status checked on 2026-12-15

- Repository `https://github.com/osman3n/dsh-plan-graph` is **public**, created
  `2026-12-04T09:55:08Z`, default branch `main` — the catalog's one-day age rule is satisfied.
- Topic `dsh-plugin` is present (also `goal-model`, `goal-board`, `graphy-planner`,
  `deepseek-harness`). Topics are set through the GitHub API; the `gh repo edit --add-topic`
  CLI form was rejected by gh 2.103.3 on this host.
- `package.json` declares `dsh.bundle` (with `cordis.patch.yml`) and `dsh.client`, exports
  `./locale/*.json` and `./icon`, and has `repository`/`homepage`/`bugs`, `license: MIT`.
- Localization at repo root: `locale/en.json`, `locale/zh.json`, `locale/zh-Hans.json`,
  `locale/zh-Hant.json`, `locale/zh-TW.json` (`meta.title`, `meta.description`);
  `README.md`, `README.zh-CN.md`, `README.zh-TW.md`; `docs/screenshots/*.png`;
  `screenshots.json` lists 18 repo-relative screenshot paths (English + Simplified +
  Traditional, active and draft views, plus research, launch and coverage-loop workflows
  and dark-theme previews).
- **Not yet done:** the v2 commits and these files are local only — `main` on GitHub still
  shows the old v1 README, and `pushedAt` is `2026-12-10T06:08:44Z`. The GitHub description
  is also still the v1 text. The catalog installs from the default branch, so pushing is a
  required release step. This checkout is ahead of `origin/main` (local commits only; no push
  was made during preparation).

## Release checklist (only after explicit approval)

1. Commit the release on `main` and push to `origin` (`git push origin main`). Confirm
   `https://raw.githubusercontent.com/osman3n/dsh-plan-graph/main/screenshots.json` and the
   18 `docs/screenshots/*.png` URLs resolve.
2. Update the GitHub repo description to the v2 sentence and confirm the `dsh-plugin`
   topic/license badge are visible on the public repo.
3. Clone or fork `awesome-dsh-plugin/awesome-dsh-plugin`, copy this entry to
   `data/plugins/osman3n__dsh-plan-graph.yml`, and run the catalog validator:

   ```powershell
   node -e "import('./scripts/lib/entries.mjs').then(m=>{const e=m.readEntries('data/plugins');const p=m.validateEntries(e);console.log(p.length?('PROBLEMS:\n'+p.join('\n')):'entry ok')})"
   ```

4. Open one PR titled `Add osman3n/dsh-plan-graph` that adds only the YAML entry. Do not hand-edit
   the generated README files.

## Entry fields

- `url`, `name`, `category: ui`, `description.en`, `description.zh` only. No `icon` field, so
  the market card falls back to the GitHub avatar; DSH's own Plugin Manager row uses the
  package's `./icon` export (`icon.png`, 512×512).
- `screenshots.json` is at the package root, so the storefront should use the 18 listed
  images instead of scraping the README.
- The catalog reads only `en` and `zh` descriptions; the `zh-Hant` locale and Traditional
  README are for DSH's own locale chain and the repository.

## Verification limits

The entry was validated on 2026-12-15 against a fresh `--depth 1` clone of
`awesome-dsh-plugin/awesome-dsh-plugin` (`npm ci`, then the `readEntries`/`validateEntries`
command above): **`entry ok`**. That checks filename, keys, category, locales, icon/tarball
rules; it does not prove a market install, which first requires the push in step 1. The
`gh repo edit --add-topic` and `gh repo view --jq` forms were rejected by gh 2.103.3 here
("accepts at most 1 arg(s), received 2"); the topics API and plain `--json` work.

The market listing, GitHub description update and PR are intentionally not done. No files
were submitted to the catalog; the temp clone was only for local validation.
