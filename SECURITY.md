# Security policy

## What Token-Saver handles

Token-Saver's proxy sits between your coding tool and the model provider, and your API key passes through
it to the provider unchanged. Token-Saver never stores the key and never writes prompt or response text to
disk — the ledger holds only hashes, token counts, timings, and rule IDs.

The proxy binds to `127.0.0.1` and is intended for local use. **Do not expose it to a network.**

## Reporting a vulnerability

Please do not open a public issue for security problems. Email the maintainers (see the address in
the repository's About section) with a description and reproduction. We aim to acknowledge within a
few days. Responsible disclosure is appreciated and credited.
