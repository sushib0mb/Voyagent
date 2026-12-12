# Class demo

Demo mode is a switch at **/demo**, which nothing on the site links to. Start demo resets the demo traveler's trips,
signs the browser in as them and turns on the developer tools and the recorded Tokyo plan, in that browser only. The
whole trip can be shown in a few minutes without waiting on Claude. It works the same with `npm run dev`, with
`npm run build` and `npm start` (with `DEV_TOOLS=1` in `.env.local`), and on a Vercel preview deployment. Never on
the production site, where `/demo` is a 404.

## Set up once

1. In `.env.local`, set an email, password and name for the demo traveler (`DEMO_EMAIL`, `DEMO_PASSWORD`,
   `DEMO_NAME`) and for a friend (`DEMO_FRIEND_...`), as in `.env.local.example`. The emails can be made up, since
   nothing is sent to them. Also set `DEV_TOOLS=1`. To use the demo on a preview
   deployment, add the `DEMO_` settings in Vercel for the Preview environment.
2. For the class, run the site with `npm run build`, then `npm start`. Pages open at once; `npm run dev` pauses on
   each page the first time.
3. Rehearse once. The hotel search and the days rebuilt around each of its three hotels are recorded
   (`lib/demoHotels.json`), so in demo mode the card fills at once and **Stay here** takes about a second, on any
   machine, with nothing cached.

## The walk-through

1. Open **/demo** in a private window and press **Start demo**. It takes a few seconds, then the landing page opens,
   signed in as the demo traveler. My trips now has:
   - **Past:** Bangkok, about three weeks ago, settled with your friend
   - **Now:** Boston, on its second day today, with spending shared with Sam
   - **Ahead:** Las Vegas and San Francisco, in about five weeks
   - **Shared with you:** your friend's Paris trip, in about three weeks
2. **New trip.** Type Tokyo, **20 Jan 2027**, **3 nights**, and leave **staying near** empty (answer yes to help
   choosing). Leave the rest as it is. Press Plan trip: the planning log plays back in about 20 seconds, then the
   trip opens.
3. **Plan tab.** "Choose your base" shows three hotels with their average ride to the sights, and under them the
   planner's own pick, the **H** on the map, which can be kept too. Pick one; the days are rebuilt around it with real
   transit (recorded, so it takes a second).
4. **Prepare tab.** The checklist, book-ahead dates, entry rules and packing.
5. **On the trip.** Open the yellow **Dev** tab on the right, pick **Day 2** as today and set a time such as 11:30.
   The tab becomes **Today**. Press **Play the trip** (the Dev drawer folds away, the player stays; its × ends it),
   then Play the day, to run the day on a fast clock. **What goes wrong** picks the scenario: the train is late (the
   day re-plans itself as it happens), or **you leave late** (the clock stops at "You are 20 min late"; press the
   banner's Re-plan the rest of today). Both re-plans are worked out as the day starts, so they show at once.
6. **Wrap up.** In the Dev tab, pick **The day after the trip**, then press **Add sample spending**: a stay, tickets,
   meals and rides paid by you and Sam. It opens Money.
7. **Money** shows spending against the plan and who owes whom. **People** shows Sam, invite links and the history.

Press Start demo again (on /demo) to reset everything between rehearsals. **Exit demo** signs out and turns the
tools off. Typing a different trip than step 2's plans for real with Claude, and costs money.

## Behind the switch

- `lib/devClock.ts`: the dev tools, the pretend date and the Tokyo recording are on in development and on Vercel
  preview deployments (any branch but `main`) and in a local build with `DEV_TOOLS=1`, never on Vercel's production:
  there `/dev`, `/demo` and `/api/demo` answer 404.
- `lib/demoSeed.ts`: the reset. The trips are kept already checked in `lib/demoTrips.json`, so a reset only writes
  rows. `npm run demo:seed` runs the same reset from the command line.
- `lib/demo.ts` and `lib/demoReplay.ts`: the Tokyo recording and its replay.
- `npm run demo:record` plans the Tokyo trip once with Claude (about $0.25) and saves it to `lib/demoTokyo.json`. Do
  this only if the trip or the planner changes, then run `npx tsx demo/hotels.ts` (free, a few minutes): it records
  the hotel search and the rebuild for each hotel to `lib/demoHotels.json`, which `lib/demoHotels.ts` serves only for
  the recorded trip (`demoKey` in `lib/demo.ts`); any other trip, or the demo trip after an edit, is done for real. `npx tsx demo/paris.ts`, then `npx tsx demo/fixtures.ts`, rebuild the
  saved trips (free).
