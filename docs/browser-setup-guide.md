# Put your project online with just a web browser

**For DL508.** No command line, no coding, no software to install. Everything here happens on the
**github.com** website in your browser. By the end you'll have a public project page and a working
**live demo** you can share with a link.

About **40 minutes**. Take it one part at a time.

**What you'll have at the end**

| | Link |
| --- | --- |
| Your project page | `https://github.com/DL508/token-saver` |
| Your live demo | `https://DL508.github.io/token-saver/` |

> You already have a ready-to-upload folder called **`DL508-token-saver`** in this download. It's set up with
> your name (DL508) everywhere, so you don't have to change anything — you just upload it.

---

## Part 1 — Make a GitHub account (5 min)

1. Go to **[github.com/signup](https://github.com/signup)**.
2. Enter your email, pick a password, and choose the username **`DL508`** (if it's taken, pick another
   and use that name everywhere below instead).
3. Verify your email when GitHub asks. That's it — no payment, GitHub is free for public projects.

---

## Part 2 — Create an empty project (repository) (3 min)

A "repository" (repo) is just a folder for your project on GitHub.

1. Sign in, then click the **+** in the top-right corner → **New repository**.
2. **Repository name:** type `token-saver`.
3. **Description:** leave blank for now (you'll fill the nicer "About" box in Part 5).
4. Choose **Public** so people can see it.
5. **Important:** leave the three "Initialize this repository" checkboxes **unticked** (no README, no
   .gitignore, no license). Your folder already has those.
6. Click the green **Create repository** button.

You'll land on a page that says "Quick setup". Keep it open.

---

## Part 3 — Upload your project files (10 min)

1. On that page, find the small link **"uploading an existing file"** (in the line
   "…or push an existing repository…" / "upload an existing file"). Click it. *(If you don't see it,
   click **Add file** → **Upload files**.)*
2. Open the **`DL508-token-saver`** folder on your computer. Select **everything inside it** (not the folder
   itself — its contents), and **drag it onto the upload area** in the browser. On Windows press
   **Ctrl+A** to select all; on a Mac press **Cmd+A**.
3. GitHub shows the files being prepared. This can take a minute. If it says there are too many files
   at once, drag them in **two batches** (for example, the folders first, then the loose files) — each
   batch becomes one upload.
4. Near the bottom, in the **"Commit changes"** box, the message can stay as it is. Click the green
   **Commit changes** button.

**A few things that are normal and fine:**

- If some folders whose names start with a dot (like `.github`) don't appear, that's OK — they're
  optional extras. Your page and demo still work without them.
- After uploading, an **Actions** tab may show a yellow dot or a red ✗. That's an automatic test run on
  GitHub's computers; **it does not affect your demo or your page being public.** You can ignore it. (A
  red ✗ usually just means not every file came across.)

When the upload finishes, your repo page shows your files and the README with its banner image. 🎉

---

## Part 4 — Turn on the live demo (5 min)

GitHub can host a web page for your project, for free. Your folder already includes the demo page
(`index.html`), so there's nothing to build.

1. On your repo page, click **Settings** (top menu).
2. In the left sidebar, click **Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**.
4. Two dropdowns appear. Open the **first** (it may say **"None"**) and choose **`main`**. For the
   **second (folder)**, pick **`/docs`** — it's always available. (`/ (root)` works too if you can
   select it; if it's greyed, just use `/docs`.) Click **Save**.
5. Wait 1–2 minutes, then refresh the page. A green banner shows your live link:
   **`https://DL508.github.io/token-saver/`**.
6. Open that link. You should see your demo — click the **save mode** switch and watch the cost drop.

> Didn't appear yet? Give it another minute and refresh the Pages settings page; the first time can be
> slow.

---

## Part 5 — Fill in the "About" box (8 min)

This is the panel on the **top-right of your project page**. It's the first thing visitors read.
Click the **gear icon ⚙** next to the word **About**, then copy each block below into place.

**Description** (paste this):

> Stop paying twice for the same prompt. Token-Saver keeps the prompt cache working for AI coding agents,
> shows where the token money goes, and helps pick the cheapest model that still does the job. Free,
> local, open-source.

**Website** (paste your demo link from Part 4):

> https://DL508.github.io/token-saver/

**Topics** (type each, pressing Enter after each one):

```
prompt-caching  llm  tokens  cost-optimization  ai-agents  claude  openai  gemini  bedrock  developer-tools
```

Tick **Use your GitHub Pages website** if offered, tick **Releases**, then click **Save changes**.

**Add a share image** (the picture shown when your link is posted in chat apps). This is set
separately: **Settings → General** → scroll to **Social preview** → **Edit** → **Upload an image** →
choose **`docs/assets/social-preview.png`** from your folder.

---

## Part 6 — Mark a version (a "release") (5 min)

A *release* is a labelled snapshot people can point to, shown on your Releases page.

1. On your repo page, look at the right sidebar for **Releases** → click **Create a new release**
   (or the link **Releases**, then **Draft a new release**).
2. Click **Choose a tag**, type **`v0.12.1`**, then click **Create new tag: v0.12.1 on publish**.
3. **Release title:** `v0.12.1 — Reliable GitHub Pages (deploy from branch)`.
4. **Description:** open the file `docs/releases/v0.12.1.md` in your folder (any text viewer), copy its
   text, and paste it here.
5. Leave **Set as the latest release** ticked. Click **Publish release**.

> Want the whole version history (v0.1 to v0.11) visible on the Releases page? Repeat this for each
> file in `docs/releases/`, using the first line of each file as the title. It's optional.

---

## Part 7 — Check it, as the public sees it (3 min)

Open your project in a **private/incognito browser window** (so you see it logged-out) and confirm:

- [ ] `https://github.com/DL508/token-saver` shows the README with the banner.
- [ ] The **About** box has your description, topics, and the website link.
- [ ] Your demo opens at `https://DL508.github.io/token-saver/` and the save-mode switch works.
- [ ] Posting your repo link in a chat app shows your share image.

All good? **You're live.** Share either link — the project page or the demo.

---

## The "About" section, in full (copy-paste pack)

Everything you paste, in one place.

| Where | What to paste |
| --- | --- |
| About → Description | *Stop paying twice for the same prompt. Token-Saver keeps the prompt cache working for AI coding agents, shows where the token money goes, and helps pick the cheapest model that still does the job. Free, local, open-source.* |
| About → Website | `https://DL508.github.io/token-saver/` |
| About → Topics | `prompt-caching llm tokens cost-optimization ai-agents claude openai gemini bedrock developer-tools` |
| Settings → Social preview image | `docs/assets/social-preview.png` |
| Release title | `v0.12.1 — Reliable GitHub Pages (deploy from branch)` |
| Release notes | contents of `docs/releases/v0.12.1.md` |

**Your README already follows the layout of a top open-source project** (modeled on
[Reactive Resume](https://github.com/reactive-resume/reactive-resume)), in this order: a banner, a
one-line value proposition, a short "Why I built this" with who benefits, a quick start, a dashboard
screenshot, the feature list, how to run it, the providers, documentation links, limitations, and the
license. **How your README maps to the Reactive Resume layout**

| Reactive Resume section | Your README has it as |
| --- | --- |
| Banner image at the top | ✅ banner linking to your live demo |
| One-line tagline + call to action | ✅ "Stop paying twice for the same prompt" + quick start |
| "You own your data" / honesty note | ✅ "no network needed", modeled-savings caveat |
| Screenshot of the product | ✅ the dashboard image |
| Features (grouped) | ✅ "What it does" |
| Templates / visuals | ✅ the feature-overview image |
| Quick Start | ✅ the install block |
| Tech stack / Documentation | ✅ "Documentation" with links |
| Self-hosting / Deploy | ✅ Docker + the setup guide |
| Support / Star history | optional — add later if you like |
| Contributing | ✅ CONTRIBUTING.md |
| License | ✅ MIT |
| *(new, personal)* **Why I built this** | ✅ added near the top, in your voice |

You don't need to change any of it. To personalize the story, edit the **"Why I built this"**
section near the top of `README.md`. Here's the version that's already in there, for
reference (make it yours):

> **Why I built this.** I kept watching AI coding agents quietly run up bills. They resend the same
> instructions on every step, and a single stray detail — a date, a folder path — turns a cheap cached
> read back into a full-price write. The fix was known, but it lived inside the kind of platform team
> most of us don't have. So I packaged that discipline into a small tool that runs on your own machine,
> never uploads your code, and explains what it's doing as it goes. I wanted the savings to be
> something anyone could get, and something you could understand rather than just trust.

---

## If something goes wrong

| What you see | What to do |
| --- | --- |
| The green "Create repository" made a repo with files already in it | You left an "Initialize" box ticked in Part 2. Easiest fix: **Settings → scroll to Danger Zone → Delete this repository**, then redo Part 2 with the boxes unticked. |
| The upload says there are too many files | Drag them in two or three smaller batches; each becomes its own upload (Part 3). |
| The folder dropdown only lets me **Save** with `/docs` | Don't pick `/docs` — your home page (`index.html`) is at the **root**, so `/docs` would 404. Save being grayed on **`/ (root)`** usually means it's **already saved that way** (check the top of the page for "Your site is live at…"). To force it: pick `/docs`, Save, then switch back to **`/ (root)`** and Save again — just end on `/ (root)`. |
| On the Pages screen, **Save** is grayed out | The **branch** box is still on **"None"** — open that first dropdown and choose **`main`**; Save then lights up. If `main` isn't listed, your files aren't committed yet: open the repo's **Code** tab, and if it's empty, redo the upload and click the green **Commit changes** button. (If the top of the Pages screen already says "Your site is live/being built", it's already set — just wait.) |
| The demo link shows "404" | Wait a couple of minutes after Part 4 and refresh; the first publish is slow. Double-check Source is **Deploy from a branch → main → / (root)**. |
| I clicked a file ending in **`.html`** on GitHub and it shows **code**, not the page | That's normal. GitHub's file view always shows the *source* of an `.html` file. To *see* the page, open it on your live site instead: the demo is `https://DL508.github.io/token-saver/`, and the one-page overview is `https://DL508.github.io/token-saver/assets/token-saver-overview.html`. (Share those **`github.io`** links, never the **`github.com/.../blob/...`** ones.) |
| A red ✗ in the Actions tab | Harmless — it's an automatic code test, not your demo. Ignore it, or re-upload any missing files. |
| The banner image is broken on the README | Not every file uploaded. Re-run Part 3 and make sure the `docs` folder went up. |
| The share image is a plain grey box | Upload the social image again (Part 5, last step). |

That's everything. If you later want to make changes, you can edit any file right in the browser:
open the file on GitHub and click the **pencil ✏️** icon.
