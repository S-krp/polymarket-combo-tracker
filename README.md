# Polymarket Combo Tracker

A mobile-first, dark dashboard for tracking Polymarket combo positions. No Polymarket credentials, wallet connection, bets, or orders. Everything in your ledger is saved in this browser on this device.

## Run locally

Requires Node.js 22 and npm.

```sh
npm ci
npm run dev
```

Open http://localhost:3000. Run `npm run lint`, `npm test`, and `npm run build` to check the project. For Vercel, import the repo as a Next.js project on the Hobby plan; no environment variables or external services are required.

## Track a combo

1. Tap **Add combo → Share link**, paste the official share URL, and tap **Load legs**.
2. Review the picks, enter your actual cost and full potential payout, and optionally record the purchase price for each leg. A share may show someone else’s stake; the app never substitutes current odds for an unknown buy price.
3. If import fails, choose **Manual entry** and enter the leg market name, outcome and buy price. You can link individual Polymarket markets to get live data and choose the outcome, or update unlinked legs manually. If all buy prices are entered, the form can estimate a payout; use the actual payout when available.
4. **Log cash-out** records proceeds, time, and the percentage of the **remaining** position sold. **History** displays finished positions. In **Funding**, log deposits and withdrawals with date and method.

The dashboard polls unresolved, linked legs in open positions every 45 seconds while a game reports live and every five minutes otherwise. A losing leg moves the combo to History immediately on the next data update. Sports scores come from Polymarket’s event feeds; outcome grading uses the market’s authoritative settlement, not an inferred score (important for props, spreads, voids, and ties). Fractional settlements do not appear as wins or losses.

Estimated cash-out is remaining potential payout multiplied by the product of unresolved leg prices. This independence approximation is not a tradable quote and cannot account for leg correlation. Sale P&L subtracts the portion of cost basis sold. Combo returns include sales and wins; net funding P&L equals withdrawals minus deposits without counting combo proceeds again. It excludes funds that are still on the platform.

## Public data and storage

- International share links: Polymarket’s Copy Link uses `polymarket.com/share/<payload>`. The site also accepts the payload as a `sharedCombo` query parameter when rebuilding a combo. The server reads market IDs and outcomes from either form and queries the same public market endpoint as the web app (`api.defi.polymarket.com/v1/markets`), with Gamma ID lookups for markets no longer returned there. Gamma market details include prices, settlement and sports event state.
- US share links: paste the `polymarket.us/combos/<token>` URL from the app (including optional referral parameters), not the share image. The public page identifies the instrument, and the server reads up to 30 legs from Polymarket US Gateway’s public `/v1/combos/<instrument>/details`, then the market, event, and settlement GET endpoints. Direct instrument combo links are also accepted. Enter your cost and payout if the link does not provide them.
- Browser data lives behind the `TrackerStorage` interface. It is not uploaded, synced, or backed up. Clearing site storage removes the ledger.
