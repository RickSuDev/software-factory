# #1180: finding the cause of the leftover BFF, and 20 runs in a row

## Finding the cause

The failure wasn't reproduced. The reviewer ran the scenario 80 times on `5d70ae5` merged with main, as four `npm run bdd:repeat -- --times 20` side by side with four busy loops, in a Linux container. All 80 passed.

A skipped cleanup step doesn't explain every failure. On `0954f59` (tests (5), run 7 of 20) one BFF was left and the other was gone. That commit still had the old `finally` block, so had stopping the test databases thrown, neither BFF would have been stopped. And cucumber-js had been killed, so its hooks couldn't have stopped Practice 1's BFF. So the step that stops the listed processes most likely ran and missed one. The cause is still unknown.

`f5509b1` makes that step print a line for each listed process it skips and why: its start time couldn't be read, it isn't running, its start time differs from the listed one (both shown), or killing it failed. `npm run bdd` prints these on stderr, and the leftover-BFF check's message holds the run's last lines, so the next failure will show its cause in the CI log.

## 20 runs in a row

Run at `f5509b1` in this cell (WSL2 Linux). The commit that adds this file changes only this file.

```
$ npm run bdd:repeat -- --times 20 --name "A BDD run whose cucumber worker dies leaves no BFF running"
Running "A BDD run whose cucumber worker dies leaves no BFF running" 20 times, one run after another.
run 1 of 20 passed (6.6s)
run 2 of 20 passed (6.0s)
run 3 of 20 passed (6.7s)
run 4 of 20 passed (6.1s)
run 5 of 20 passed (6.4s)
run 6 of 20 passed (5.5s)
run 7 of 20 passed (5.2s)
run 8 of 20 passed (6.1s)
run 9 of 20 passed (8.0s)
run 10 of 20 passed (9.5s)
run 11 of 20 passed (8.2s)
run 12 of 20 passed (10.3s)
run 13 of 20 passed (11.3s)
run 14 of 20 passed (6.4s)
run 15 of 20 passed (6.2s)
run 16 of 20 passed (5.5s)
run 17 of 20 passed (6.8s)
run 18 of 20 passed (7.2s)
run 19 of 20 passed (7.2s)
run 20 of 20 passed (5.9s)
20 of 20 runs passed.
```

The reviewer's own 20 runs, on `f5509b1` merged with main at `2edc79b`, also all passed (5.0s to 12.9s each).
