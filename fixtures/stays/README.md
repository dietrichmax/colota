# Stay fixtures

The stay rule as cases: points in, the day's trips and stays out, each stay with the named place it takes. `dayEntriesOf` and `placeAt` in `packages/shared/src/stays.ts` are the rule, and Colota Server's `test/stays.test.ts` replays every case through them. Change a case only together with the rule.

Points are `[latitude, longitude, unix seconds]` between 11:00 and 12:00 UTC on one day, as in `fixtures/trips`, and overrides are `[before timestamp, after timestamp, action]`, `0` merging and `1` splitting. A place is a `name`, its centre and its `radius` in metres. A stay runs from `start` to `end` and sits at `latitude` and `longitude`, rounded to 7 decimals; `place` is the name of the place it takes, or null. Stationary runs jitter by 22 m north or south and 20 m east or west, so a stay's mean can be checked by hand; the Kiosk sits 0.0004° (44.478 m) north of the stay it may name.
