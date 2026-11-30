# Evaluation: Voyagent against a plain chatbot

The same 20 trip requests ([requests.json](requests.json)) go to two arms, and one referee, the app's own `evaluatePlan` ([lib/checker.ts](../lib/checker.ts)), scores both.

| Arm | What runs |
|---|---|
| `baseline` | One request to the model with no tools. It returns the itinerary as JSON: place names, times, durations, costs. Names are then looked up on OpenStreetMap. |
| `voyagent` | `runPlanner` ([lib/planner.ts](../lib/planner.ts)) unchanged: map search, web search, scheduler, transit verification. |

Both use `PLANNER_MODEL` and `PLANNER_EFFORT` (default `claude-opus-5-5`, `low`).

## How to run

```bash
npm run eval -- --dry-run                      # mocked model, 2 requests, free
npm run eval -- --check                        # every request's city, airports and hotel resolve, free
npm run eval -- --real --max-usd 5 --only "bos-museums,par-classic" # pilot, costs money
npm run eval -- --real --max-usd 30            # all 20, costs money
npm run eval -- --report --run claude-opus-5-5-low                  # rescore saved outputs, free
```

In Windows PowerShell, write `npm.cmd` instead of `npm`, otherwise the `--` is lost. Keep the quotes around a comma list.

- `--real` needs `ANTHROPIC_API_KEY` in `.env.local` or `.env` in the folder you run from.
- Outputs go to `results/<model>-<effort>/` (`--run` renames it): `raw/` holds each model output, `summary.json` and `summary.md` the scores. A run with `--only` or `--arms` writes `summary-partial.*`.
- Running again resumes: finished model runs are not paid for twice, so the pilot counts toward the full run. A run that failed after reaching the model is retried only with `--retry-failed`.
- `--max-usd` covers everything already spent in that results folder. It is checked **between** model runs, so one run can overshoot it.
- A full run is slow, expect one to two hours: the public map and transit APIs allow about one request a second.
- The requests are dated January and February 2027. Once a date passes, move it forward, since past timetables are not served.

## Metrics

| Metric | Meaning |
|---|---|
| Usable plans | Plans that pass `isUsable` in [score.ts](score.ts), see below |
| No plan produced | The arm failed (refusal, cut-off or invalid output, no schedule). Counts as not usable |
| Plans with zero errors | The checker found no error-level issue |
| Zero errors, ignoring `missed_start` | The same, forgiving the plan's own clock times |
| Errors per plan | Mean checker errors over plans that exist |
| Places not found | Stops whose name OpenStreetMap does not have within 60 km: invented, misnamed or unmapped |
| Plans over budget, mean overrun | Checker total above the budget, and by what percent for those plans |
| Stops per day | Guards against an arm looking good by planning less |
| Tokens, searches, cost, seconds | Per trip, from the API's usage figures. Web search is priced at $10 per 1,000 |

Error codes: `closed` (visit outside opening hours), `missed_start` (arrives over 15 minutes after the planned time), `misses_flight` (not at the airport 2 hours ahead), `day_too_long` / `day_too_short` (back at the hotel outside the pace's window), `no_dinner` / `dinner_time`, `no_transit` (a walk over an hour on a transit-only trip), `over_budget`, `unknown_place` / `unknown_hotel`, `date_out_of_range`.

## The usable-plan rule

`isUsable(score)` is the headline number. It currently requires zero checker errors **and** every place found. It can use any field of `Score` ([types.ts](types.ts)). After changing it, `--report` recomputes the tables for free.

## Fairness choices

- The baseline prompt states every rule the checker enforces (pace windows, dinner, airport margins, budget scope).
- An unfound stop keeps its time, meal and cost at the previous location, with no travel and unknown hours. It is counted once, as not found, and cannot also cause a missing dinner or a short day. This favors the baseline.
- A failed map lookup (outage, rate limit) stops that trip's scoring and is never counted as an unfound place. `--report` tries it again.
- Both arms are rescored by the same call. Only requests that both arms have results for are compared.

## Limits to state when presenting results

- **The referee is the app's own.** Voyagent checks and repairs its plan against the same rules before showing it. The result shows what that verification loop and its data add, not an independent judgement of trip quality. Taste, relevance to interests and restaurant quality are not measured.
- **Voyagent cannot name an unfound place**, because it only picks from map results. For the baseline, "not found" includes real places that OpenStreetMap lacks or spells differently. Read the names in `summary.md` before calling any of them invented.
- **`missed_start` hits the baseline harder**: its printed times are treated as promises, while Voyagent's times come out of the checker. Quote the "ignoring `missed_start`" row next to it.
- **Costs and travel times are not ground truth.** Prices are each model's own estimates, opening hours are often missing (counted as open), and dates over 14 days out borrow an earlier week's timetable.
- One run per request: model output varies between runs.

## Cost estimate for a full run

**This is an estimate. No real request has been run**, and the repository has no logged token figures from earlier runs. Opus 5.5 at low effort: $4 input, $5 cache write, $0.20 cache read, $20 output per million tokens.

Measured in the dry run (real map data, scripted model, no web search): the planner made 5 calls per trip and sent about 104,000 characters in total, so its conversation reaches roughly 10,000 tokens before web search results and thinking. A real run has more turns and adds web search results, which are assumed to be the largest part.

| Voyagent, per trip (assumed) | Low | Expected | High |
|---|---|---|---|
| Cache write tokens | 40k, $0.20 | 80k, $0.40 | 160k, $0.80 |
| Cache read tokens | 150k, $0.03 | 350k, $0.07 | 1M, $0.20 |
| Uncached input tokens | 15k, $0.06 | 40k, $0.16 | 100k, $0.40 |
| Output tokens | 7k, $0.14 | 12k, $0.24 | 28k, $0.56 |
| Web searches | 4, $0.04 | 6, $0.06 | 6, $0.06 |
| **Total** | **$0.47** | **$0.93** | **$2.02** |

The baseline sends under 1,000 tokens and is assumed to return 2,000 to 7,000 with thinking: **$0.04 to $0.15 per trip**, about $0.07 expected.

| Run | Low | Expected | High |
|---|---|---|---|
| Pilot, 2 requests | $1 | $2 | $4 |
| All 20 requests (including the pilot) | $10 | **$20** | $43 |

Run the pilot first: its `summary-partial.md` gives real per-trip costs, so multiply by 10 before approving the rest.
