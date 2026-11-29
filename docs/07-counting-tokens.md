# 7. Counting tokens, and why "characters ÷ 4" isn't good enough

*How Token-Saver estimates token counts, how accurate it is, and how to make it exact for your models.*

## Why Token-Saver needs to count at all

Your bill always comes from the provider's own usage numbers, so Token-Saver never estimates *cost*. It
estimates tokens only where it must judge a prompt **before** the provider answers:

- Is the reusable prefix long enough to be cached at all? Below the minimum (512–4,096 tokens,
  depending on the model) caching silently does nothing.
- How big is the shared prefix, so how much does each avoidable cache write waste?

Getting these wrong is not academic. An undercount can pass a minimum check the prefix actually
fails; an overcount inflates the waste Token-Saver reports.

## How tokenizers really work

A tokenizer doesn't divide text by a constant. Byte-pair-encoding (BPE) tokenizers, used by every
major model, work in two steps:

1. **Pre-tokenize.** Split the text into pieces: words (often with their leading space, as in " the"),
   runs of 1–3 digits, runs of punctuation, and whitespace.
2. **Merge.** Encode each piece with a learned vocabulary. Common words become a single token; rare
   or long words, IDs and unusual scripts break into several.

That is why "characters ÷ 4" fails in both directions:

| Kind of text | Real tokens vs chars÷4 | Why |
| --- | --- | --- |
| English prose | chars÷4 **overcounts ~30%** | common words are one token each, but average 5–6 characters |
| IDs, hashes, timestamps | chars÷4 **undercounts ~60%** | letters and digits alternate, so every few characters starts a new piece |
| Numbers, tables | chars÷4 **undercounts ~55%** | digits are grouped at most 3 per token |
| Chinese / Japanese | chars÷4 **undercounts ~65%** | roughly 0.7 tokens per character, not 0.25 |

## What Token-Saver does: three tiers

**1. A BPE-shaped estimate (the default, no dependencies).** Token-Saver splits text exactly the way the
o200k pre-tokenizer does, then prices each piece: one token for a common-length word, extra tokens
for long words, one per digit group, about 0.7 per CJK character, and so on. The four parameters were
tuned against a real tokenizer on one corpus, then judged on a **held-out** corpus of styles they
never saw (Go, YAML, SQL, logs, German, HTML, shell, CSV, Japanese, tool output):

| | chars ÷ 4 | Token-Saver heuristic |
| --- | --- | --- |
| Mean error, held-out | 30.6% | **6.0%** |
| Worst single sample | −66% (Japanese) | −13% (German) |

Run `npm run tokenizer:accuracy` to reproduce this. The test suite re-measures it on every run, so a
regression fails CI.

**2. Calibration from your own usage.** The ground truth above is OpenAI's o200k tokenizer. Claude
and Gemini use different vocabularies; Claude models from Opus 4.7 onward use a newer tokenizer
again. So Token-Saver learns a correction factor per model from data you already have. On a session's
first call that reads from cache, the provider's "cache read" count *is* the true size of the prefix
Token-Saver estimated. Comparing the two over many calls gives the factor:

```sh
npm run calibrate     # learns factors from token-saver-ledger.jsonl, saves token-saver-calibration.json
```

Token-Saver loads `token-saver-calibration.json` automatically on start. It uses the median ratio (robust to
odd calls), ignores implausible ratios, needs 5+ samples per model, and divides out any factor that
was already active, so re-calibrating never compounds.

**3. Exact counts from the provider.** Anthropic and Gemini offer free endpoints that count with the
model's real tokenizer:

```sh
export ANTHROPIC_API_KEY=…            # or GEMINI_API_KEY=…
npx token-saver tokens request.json --exact --save
```

`--exact` prints the true count and how far the estimate was off; `--save` stores the ratio as that
model's calibration factor. One call is enough to calibrate a model for a whole fleet.

## What to take away

- Never budget with characters ÷ 4; it's wrong by about a third on ordinary text, and worse on IDs.
- Estimates are for *decisions*; cost should always come from the provider's usage fields.
- Calibrate once per model you use, from your ledger or one exact count, and Token-Saver's minimum-length
  checks and waste figures track your provider's real tokenizer.
