# Publish Token-Saver to GitHub — a complete beginner's guide

No prior GitHub experience needed. By the end you'll have a **public repository**, a **live demo
website**, a **version history on the Releases page**, and a filled-in **About** panel — the things a
visitor sees first.

About **45 minutes**. Every command goes into a terminal (the **Terminal** app on Mac/Linux, or
**PowerShell** on Windows); type it and press Enter. Every "you'll see" block is real output.

**What you'll end up with**

| | Where it lives |
| --- | --- |
| Your code, public | `https://github.com/DL508/token-saver` |
| A live demo site | `https://DL508.github.io/token-saver/` |
| The version history | the repo's **Releases** page |
| An "About" panel | the box on the top-right of the repo page |

Replace **`DL508`** throughout with your GitHub username (or organization name).

---

## Part 1 — Install the three tools (10 min)

You need a GitHub account, Git, and Node.js.

1. **GitHub account** — sign up at [github.com/signup](https://github.com/signup) if you don't have one.
2. **Git** — download from [git-scm.com/downloads](https://git-scm.com/downloads), accept the
   defaults. Then, in a terminal:
   ```
   git --version
   ```
   You should see a version (2.28 or newer is best).
3. **Node.js** — download the **LTS** version from [nodejs.org](https://nodejs.org). Then:
   ```
   node --version
   ```
   It must start with `v22` or higher.

**Tell Git who you are** (once per computer):
```
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

> **Optional but easier:** install the **GitHub CLI** from [cli.github.com](https://cli.github.com).
> It turns several steps below into one command. Each step shows both the website way and the CLI way.

---

## Part 2 — Get the project ready on your computer (5 min)

1. **Unzip** the Token-Saver download. Inside it is a folder called **`token-saver`** — that folder *is* the
   repository you'll upload. (The other folders — `overview`, `research` — are extras you keep for
   yourself.)
2. **Open a terminal inside the `token-saver` folder:**
   - **Mac:** type `cd ` (with a space), drag the `token-saver` folder onto the terminal window, press Enter.
   - **Windows:** open the `token-saver` folder, click the address bar at the top, type `powershell`, Enter.
3. **Check you're in the right place:**
   ```
   npm pkg get name
   ```
   You should see `"token-saver"`.
4. **Install and prove it works** (this is the version you're about to make public):
   ```
   npm install
   npm test
   ```
   The tests finish with `# pass 169` and `# fail 0`. If you see that, you're publishing a
   working project.

---

## Part 3 — Put your GitHub name into the project (2 min)

The project's links and badges use a placeholder, `DL508`, in a few files. One command replaces
them all. **Preview first** (this changes nothing):
```
npm run github:setup -- DL508 --dry-run
```
You'll see the list of files it would change. Then do it for real:
```
npm run github:setup -- DL508
```
It ends with `Done. No placeholders remain.` (If your repository won't be named `token-saver`, add the name:
`npm run github:setup -- DL508 my-repo-name`.)

> From now on `npm test` shows **one skipped test**. That's expected — one test only checks the
> placeholders, which are now gone.

---

## Part 4 — Create the empty repository on GitHub (3 min)

**On the website:**
1. Go to [github.com/new](https://github.com/new).
2. **Repository name:** `token-saver` (or your chosen name).
3. Choose **Public** so the world can see it.
4. **Do not tick any "Initialize" box** — no README, no .gitignore, no license. Your project already
   has all three, and ticking these makes the first upload fail.
5. Click **Create repository**. Keep the page open; it shows your repository's address.

**Or, with the GitHub CLI:** skip this part — Part 5's CLI option creates the repo for you.

---

## Part 5 — Upload the code (5 min)

In the terminal from Part 2:

```
git init -b main
git add .
git commit -m "Token-Saver v0.12.0"
git remote add origin https://github.com/DL508/token-saver.git
git push -u origin main
```

**Signing in when you push.** GitHub will ask you to authenticate (it won't accept your website
password on the command line). Pick one:
- **GitHub CLI:** run `gh auth login` once, follow the prompts, then push again. Easiest.
- **Personal access token:** on GitHub, go to **Settings → Developer settings → Personal access
  tokens → Tokens (classic) → Generate new token**, tick the **`repo`** box, create it, and paste the
  token when Git asks for a password.
- **SSH key:** advanced; see [GitHub's SSH guide](https://docs.github.com/authentication/connecting-to-github-with-ssh).

> **Notes for first-timers.** `git init -b main` needs Git 2.28+. On older Git, run `git init`, then
> after the commit run `git branch -M main`. If `git status` lists a `node_modules` folder, you're in
> the wrong folder — `cd` into `token-saver` first; the project already ignores `node_modules`.

**All-in-one with the GitHub CLI** (creates the repo and uploads together — skip Part 4):
```
git init -b main
git add .
git commit -m "Token-Saver v0.12.0"
gh repo create DL508/token-saver --public --source=. --remote=origin --push
```

Open `https://github.com/DL508/token-saver` — your code is live. The front page shows the README with the
banner at the top. In the **Actions** tab you'll see a workflow called **CI** running; within a few
minutes it turns green, which is your public proof that everything passes.

---

## Part 6 — Fill in the "About this project" panel (6 min)

This is the box at the **top-right of the repo page**. It's the first thing visitors read, so it's
worth getting right. Click the **gear icon (⚙)** next to the word **About**.

**1. Description.** Paste this — it's specific, honest, and avoids absolute claims like "completely
secure" that scare people off:

> Stop paying twice for the same prompt. Token-Saver keeps the prompt cache working for AI coding agents,
> shows where the token money goes, and helps pick the cheapest model that still does the job. Free,
> local, open-source.

**2. Website.** Leave blank for now. After Part 7 turns the demo on, come back and paste your live
site: `https://DL508.github.io/token-saver/`.

**3. Topics** (tags that help people find the project). Add these — each is a real, searchable topic,
and none is stale or cryptic:

```
prompt-caching  llm  tokens  cost-optimization  ai-agents  claude  openai  gemini  bedrock  developer-tools
```

**4. Checkboxes:** tick **Releases** and (optionally) **Packages**. Click **Save changes**.

**5. Social preview image** (the picture shown when your repo is shared on Slack, X, LinkedIn). This
is set in a different place: **Settings → General → Social preview → Edit → Upload an image**, and
upload **`token-saver/docs/assets/social-preview.png`** (1280×640, included in the project). Without this,
shares show a plain grey box.

**6. Check the README renders.** Scroll the front page: the banner image shows, headings are styled,
and the feature overview picture appears. If an image is broken, it's usually a path typo in the
README.

---

## Part 7 — Turn on the live demo (5 min)

The repo ships a ready-made demo page (`index.html` at the top level), so GitHub can host it with no
build step.

1. On the repo page go to **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **Deploy from a branch** (not "GitHub Actions").
3. Two dropdowns appear. Set the branch to **`main`**. For the folder, pick **`/docs`** (recommended
   — GitHub always offers it); **`/ (root)`** also works if it's available. Click **Save**. (If **Save**
   stays grey, the branch box is still on **"None"** — open it and pick `main`.)
4. Wait 1–2 minutes and refresh. The **Settings → Pages** screen shows your live link:
   `https://DL508.github.io/token-saver/`. Open it — you should see the animated page. Click the **save
   mode** switch to watch the cost drop.

**Now finish the About panel:** go back to the ⚙ (Part 6) and paste that link into **Website**.

> **Why `/docs`?** The repo ships the demo page (`index.html`) in **both** the root and the `docs/`
> folder, so "Deploy from a branch" works with whichever folder GitHub lets you choose. `/docs` is the
> safest because GitHub always offers it. **Why not "GitHub Actions"?** That waits for a build workflow
> that can silently do nothing on a first setup (and the `.github` folder may not upload via the browser).
>
> **Advanced, optional:** the repo also includes a richer multi-page landing in `site/`. To publish
> that instead, set **Source: GitHub Actions** and run the **"Deploy site to Pages (optional)"**
> workflow from the Actions tab. You don't need this.

---

## Part 8 — Publish the different versions (8 min)

Token-Saver has a full version history (v0.1.0 through v0.12.0) written up in `docs/releases/`. On GitHub,
versions are shown on the **Releases** page. Here's the plain-English vocabulary, then two ways to do
it.

- **Version number** (like `0.11.0`) follows *semantic versioning*: `MAJOR.MINOR.PATCH`. The patch
  number rises for fixes, minor for new features, major for breaking changes.
- **Tag** = a permanent bookmark on a commit, named `v0.12.0`.
- **Release** = a tag plus a title and notes, shown on the Releases page and emailed to watchers.

### Option A — recommended: publish the current version now

Publish **v0.12.0** today, and release each future version as you make it (Part 10). The full history
stays readable in `CHANGELOG.md` and `docs/releases/`.

**With the GitHub CLI** (one command, uses the ready-made notes):
```
git tag -a v0.12.0 -m "Token-Saver v0.12.0"
git push origin v0.12.0
gh release create v0.12.0 --title "v0.12.0 — Renamed to Token-Saver" --notes-file docs/releases/v0.12.0.md
```

**On the website instead:** repo page → **Releases** (right sidebar) → **Draft a new release** →
**Choose a tag** → type `v0.12.0` → **Create new tag** → Title `v0.12.0 — Renamed to Token-Saver
` → open `docs/releases/v0.12.0.md`, copy its text into the description → **Publish release**.

### Option B — optional: show the whole version timeline at once

If you'd like every version listed on the Releases page from day one, create a tag and release for
each. **Be honest about one thing:** because your upload is a single starting commit, these tags all
point at that one commit — they're a readable timeline, not recovered history. The real history is in
`CHANGELOG.md`.

Paste this block (GitHub CLI required). It creates a release for each notes file, titled from its
heading:
```
for f in docs/releases/v*.md; do
  v="$(basename "$f" .md)"                                  # e.g. v0.12.0
  title="$(grep -m1 '^# Release' "$f" | sed 's/^# Release //')"
  git tag -a "$v" -m "Token-Saver $v" 2>/dev/null || true
  git push origin "$v"
  gh release create "$v" --title "$title" --notes-file "$f" || true
done
```
On Windows, run this in **Git Bash** (installed with Git) rather than PowerShell. Afterwards, mark the
newest as "Latest" if GitHub doesn't already: Releases → the top one → Edit → tick **Set as the latest
release**.

> Either way, add a short line to `CHANGELOG.md` and a file in `docs/releases/` for each *new* version
> you ship, so the history keeps itself.

---

## Part 9 — Final public check (3 min)

Open `https://github.com/DL508/token-saver` in a private/incognito window (so you see it as the public does)
and confirm:

- [ ] The README shows, with the banner and the feature overview image.
- [ ] The **About** box has your description, topics, and the website link.
- [ ] The **Actions** tab shows **CI** green ✓.
- [ ] The **Releases** page lists at least **v0.12.0**.
- [ ] Your **live site** opens at `https://DL508.github.io/token-saver/`, and the demo switch works.
- [ ] A share preview shows your social image (test by pasting the repo link into any chat app).

If all six are true, your project is public and demo-ready.

---

## Part 10 — Shipping future versions

The everyday cycle once it's live:
```
git checkout -b my-change        # a branch for your work
# ...edit files...
npm test && npm run docs:check   # must pass
git commit -am "feat: describe the change"
git push -u origin my-change
```
Open a Pull Request on the website (or `gh pr create --fill`). CI checks it; merge when it's green.
When you release a new version:
1. Add it to `CHANGELOG.md` and add `docs/releases/vX.Y.Z.md`.
2. Raise `"version"` in `package.json`.
3. Tag and publish as in Part 8, Option A.

The CI, Pages, and Live-verify workflows all keep running on their own.

---

## Troubleshooting

| What you see | Fix |
| --- | --- |
| `! [rejected] main -> main (fetch first)` on the first push | The GitHub repo was created *with* a README/license. Delete it (Settings → Danger zone) and recreate it empty, or run `git pull origin main --rebase --allow-unrelated-histories` then push |
| `Support for password authentication was removed` | Use `gh auth login`, a personal access token, or SSH (Part 5) |
| `remote origin already exists` | `git remote set-url origin https://github.com/DL508/token-saver.git` |
| `src refspec main does not match any` | Nothing is committed yet — run the `git add .` and `git commit` lines first |
| `node_modules` appears in `git status` | You're in the outer folder; `cd token-saver` first |
| The Pages link 404s right after enabling | Give the first deploy a minute or two; check the Actions tab for the "Deploy site to Pages" run |
| A README image is broken | A path typo; or you renamed a file in `docs/assets/`. Compare with the README's image links |
| Share preview shows a grey box | The social-preview image wasn't uploaded — redo Part 6, step 5 |
| CI is red on **Format** or **Docs check** | Run `npm run format` (or fix the broken doc link `docs:check` names), commit, push |

---

## Copy-paste pack

Keep these handy while filling in the forms.

**About → Description**
> Stop paying twice for the same prompt. Token-Saver keeps the prompt cache working for AI coding agents, shows where the token money goes, and helps pick the cheapest model that still does the job. Free, local, open-source.

**About → Topics**
`prompt-caching llm tokens cost-optimization ai-agents claude openai gemini bedrock developer-tools`

**About → Website** (after Part 7): `https://DL508.github.io/token-saver/`

**Social preview image:** `docs/assets/social-preview.png`

**Release title for v0.12.0:** `v0.12.0 — Renamed to Token-Saver`
**Release notes source:** `docs/releases/v0.12.0.md`
