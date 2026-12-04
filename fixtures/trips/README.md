# Trip fixtures

The trip rule as cases: points in, trips out. `segmentTrips` in `packages/shared/src/trips.ts` is the rule; the app's `tripFixtures.test.ts` runs it with its default gap and checks every trip, and Kotlin's `DailyStatsFixturesTest` checks that `getDailyStats` counts the same trips with the same total distance. The browser uses the shared code. Change a case only together with every side.

Points are `[latitude, longitude, unix seconds]` between 11:00 and 12:00 UTC on one day, so they stay on one local day from UTC-11 to UTC+11. Overrides are `[before timestamp, after timestamp, action]`, `0` merging and `1` splitting. Moving runs step along a meridian, 0.001° (111.195 m) a leg unless the case says otherwise, so each distance can be checked by hand; the two extent cases sit 0.08 m and 0.04 m either side of the 100 m a trip has to span. Stationary runs jitter by 22 m, so a run the rule drops still carries distance the day must not count.
