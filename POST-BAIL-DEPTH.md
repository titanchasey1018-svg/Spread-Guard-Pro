# Paper bounce-bail depth observations

After an automated Paper bounce-bail close, the observer requests the original market's public order book immediately after the recorded fill and at +5, +15, and +30 seconds. It uses YES bids for UP, NO bids for DOWN. It does not hold inventory, change a stop, submit an order, retry a request, or follow a new market. No recorder runs in the automated test app; unit tests inject mock books. An interrupted process can leave a sequence incomplete.

Records append to `post-bail-depth.jsonl` in `SPREAD_GUARD_STATE_DIR` (app directory if unset), separate from the trade journal. No restart, install, or change to existing state is part of this patch. After an approved install and a qualifying Paper close, inspect with:

```sh
tail -n 4 /var/lib/spread-guard/post-bail-depth.jsonl
```

Group by `tradeId` and `soldAt` (Unix milliseconds). Each row includes its offset, original ticker, held side, exit quantity, actual exit price, allocated fee-inclusive entry cost, actual sale fee and realized P&L for the closed quantity. An earlier partial sale is not replayed. `levels` is the returned held-side ladder, best first, as `[dollars per contract, available contracts]`. `avgBidUsd`, `grossUsd`, `modeledSellFeeUsd`, `hypotheticalNetUsd` and `deltaVsBailUsd` describe walking that ladder for the full quantity, rounding simulated fees up per consumed price level.

`observed_depth` means enough displayed size for an estimate, not a guaranteed fill. REST request and receive times are local; `sourceTime` is null because this book payload provides no verified exchange update timestamp. The zero-offset observation is after the close, not the exact book at execution. A checkpoint over 1.5 seconds late, an expired market, stale HTTP cache, invalid/thin book, timeout or throttling produces no hypothetical P&L. No last-price substitution or interpolation. At most two observer requests may be in flight; a 429 starts a 30-second observer-only cooldown. File errors warn on stderr without entering sell retries.

For comparisons, report coverage separately at each delay, distinguish missing rows from observed losses, and compare the same matched set of trades. Only fresh observations after installation can be collected; this cannot fill gaps in historical logs.
