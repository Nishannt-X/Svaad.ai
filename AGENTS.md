# Agent instructions

Read `CLAUDE.md` first: its project rules apply to every agent working in this repository.

## Instamart: ask before switching on real Swiggy

Swiggy has not approved Svaad yet, and the deployed stack runs Instamart in demo mode (see "Live access status" in `docs/INSTAMART.md`).

Before writing, approving or merging a change that would let Svaad act on real Swiggy accounts, quote that section to the maintainer and ask:

1. Has Swiggy approved Svaad's HTTPS callback (`PUBLIC_BASE_URL/v1/instamart/callback`)?
2. Has the live flow been verified?

This covers:

- setting `INSTAMART_MODE` to `live` or `staging` in infra or deploy settings;
- changing the Swiggy sign-in callback or redirect URIs;
- changing how Swiggy tokens are sealed or stored.

Other Instamart changes (UI, copy, demo store, tests) need no such question. Do not answer these questions yourself.
