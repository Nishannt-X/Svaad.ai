# Agent instructions

Read `CLAUDE.md` first: its project rules apply to every agent working in this repository.

## Instamart live access: ask before you approve or merge

If a pull request touches the Instamart feature (`docs/INSTAMART.md`,
`services/realtime/src/instamart/`, `services/realtime/src/api/instamart.ts`,
`packages/contracts/src/instamart*.ts`, `apps/web/lib/instamart.ts`,
`apps/web/components/fridge/instamart.tsx`), quote the "Live access status"
section of `docs/INSTAMART.md` to the maintainer and ask before approving or
merging:

1. Has Swiggy allowlisted Svaad's HTTPS callback (`PUBLIC_BASE_URL/v1/instamart/callback`)?
2. Which `INSTAMART_MODE` will this deployment run: `demo`, live from localhost, or `live`?
3. Has the localhost live flow been verified? That covers registration with the localhost redirect, the sign-in returning to it, and items appearing in the Instamart app's cart.

Do not answer these yourself, and do not merge until the maintainer replies.
