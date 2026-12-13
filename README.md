# Voyagent

Team: Taizo Azuchi and Ekabhat Charnnarong

Run `npm install`, then `npm run dev`, and open http://localhost:3000. The settings are already in `.env.local`. You
start as a guest, so you don't need to sign up.

We left our dev tools in so you can see every part of a trip without waiting for real dates.

**To see what we showed in class,** go to `/demo` and press Start demo.

1. Press New trip and plan Tokyo, January 20, 2027, 3 nights, with no hotel. Then pick one of the hotels it suggests.
2. Open the Boston trip and go to Today. Open the yellow Dev tab on the right, press Play the trip, then Play the day.
   A ride runs late and the app re-plans the rest of the day, which takes about two minutes.
3. Open Money on the same trip to see who owes whom.

**To simulate other situations,** go to `/dev` and press any button. We recommend:

1. Load Rome → Florence → Rome, for a trip with several cities.
2. Tokyo without a hotel, for hotels ranked by transit time to your sights.
3. Running late, for choosing what to keep when a day falls behind.
4. Two past trips for the profile, for what the app learns about you.

**To plan your own trip,** add a Claude API key on the Account page first. Nothing above needs one.

**To use it from your own agent,** stay signed in from the demo and run this in a terminal:

```bash
claude mcp add --transport http voyagent http://localhost:3000/api/mcp
```

Then type `/mcp` in Claude Code, pick voyagent and choose Authenticate. A Voyagent page opens where you press Allow. After
that, ask it to plan or change a trip.

The Tokyo plan in the demo is a recording, so it finishes in seconds. A real plan takes a few minutes. The map and
transit services are free and slow, so a button on `/dev` can take a minute or two.
