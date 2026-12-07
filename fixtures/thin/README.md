# Thinning fixtures

The rule a phone thins a UTC day's points by before it seals them into a summary block (`apps/server/FORMATS.md`, Summary), as cases: points in, kept points out. `thinPoints` in `apps/server/web/src/history/thin.ts` is the rule and `apps/server/test/thin.test.ts` replays every case; the app's `ThinPoints` keeps exactly the same points, which `ThinPointsTest` replays. Change a case only together with every side.

Points are `[lat, lon, unix seconds, local date]`, with `lat` and `lon` in 1e-7 degrees as a block encodes them, so both sides thin the same numbers; the date is given, so no side needs time zone data. A case's `splits` are the indices of points a split edit starts a trip at, which end a piece as a gap does. Kept points are `[index, count, path]`: the index into `points`, how many points it stands for (itself and the dropped ones before it) and the path in centimeters from the kept point before it, 0 for the first.
