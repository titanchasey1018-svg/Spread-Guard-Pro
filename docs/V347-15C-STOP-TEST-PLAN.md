# v347 plan: Live 15c contract-stop test

Status: plan only. Nothing in the bot changes. The stop size is an existing setting (allowed range 6 to 15c), so the test needs no code change and no restart.

## Why test it
- 13 Live trades since 2026-12-07T00:00:00Z ended by the 10c contract stop. The market then won on 7 and lost on 6.
- The stop-timing replay (v346, calibrated: it fired on 13 of 13 real stops, median 1c from the real sale price, replay -$27.19 against actual -$28.31) valued the same 13 trades under other stops: 12c -$23.24, 15c -$20.94, 20c -$17.35, a 10 or 15 second grace period about -$27.8.
- The gain comes from holding recovered winners. Recovered trades were valued at the market result, which is an upper bound, because the bot's profit-trailing exit would sell some of them earlier for less.
- The cost is bigger losses on markets that do not recover. In the replay the worst single loss rises from about -$2.60 to -$6.33.
- At 10 stops the same question looked neutral, so the result has moved with sample size. This is a lead, not a rule.

## What changes
One setting only: Contract stop size, 10c to 15c. Nothing else.
- Stays unchanged: entry rules, 62c/69c price limits, profit trailing, spot reversal, real-book exits, dip exit off, position size, day-loss cap.
- No grace period (the replay showed no gain).
- 20c is not tested (the maximum allowed size is 15c).

## Steps (no restart)
1. Wait until no position is open. Do not change the size mid-trade.
2. Open Settings, Live trial, Contract stop. Set the size to 15. Press Save. The status should read "Stop size saved."
3. Confirm the contract stop is still on and the chart's STOP line sits 15c below the buy price on the next trade.
4. Note the UTC time of the save (the activity log shows the Live trial options line; add 5 hours to New York time). That time is the new cutoff, called CUTOFF15 below.
5. A restart clears the Live trial toggles and the stop size. If the bot restarts, redo the Live trial setup, set the size to 15 again, and record a new cutoff.

## Judging (fixed in advance)
Wait for 10 to 15 contract stops at 15c since CUTOFF15 (about 22 to 33 trades at the recent stop rate). No judgement before 10 stops.

Reports, one at a time, with new output file names:
- Stop batch: `scripts/stop-batch-report.js --since CUTOFF15 --stop 15`
- Stop timing: `scripts/stop-timing-report.js --since CUTOFF15 --live-stop 15`
- Streak and follow-through reports as before.

Judge on money, not win rate:
1. Net per stopped trade at 15c, against the 10c replay on the same trades (the stop-timing report prints both, and its CALIBRATION line must say replay trusted).
2. Average and worst loss at 15c against the 10c numbers (average loss -$2.12, worst about -$2.60).
3. Net per trade over all trades since CUTOFF15 against the 24 trades before it (+$0.30 per trade since the first cutoff).

Keep 15c only if the stopped trades beat the 10c replay on the same trades and the larger losses did not wipe out the gain. Otherwise set the size back to 10 and Save. Either way the day-loss cap stays as set.

## Risks stated up front
- Each full stop loss is larger: about 15c times the contract count, plus fees, instead of about 10c.
- Fast stops (within 8 seconds of the buy) split evenly between recoveries and real losses, so some of the gain depends on luck in a small sample.
- Real exits can sell below the stop line when the bid gaps; the replay assumes the recorded bid.
- If the result is mixed, the answer is no change, not a different guess.
