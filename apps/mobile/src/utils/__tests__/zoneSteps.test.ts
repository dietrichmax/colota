import { MINUTE_STEPS, RADIUS_STEPS, stepValue } from "../zoneSteps"

describe("stepValue", () => {
  it.each([
    [0, 10],
    [10, 20],
    [55, 60],
    [90, 100],
    [100, 150],
    [120, 150],
    [450, 500],
    [500, 600],
    [1000, 1100]
  ])("takes the radius up from %d to %d", (from, to) => expect(stepValue(from, "up", RADIUS_STEPS)).toBe(to))

  it.each([
    [1100, 1000],
    [600, 500],
    [500, 450],
    [150, 100],
    [120, 100],
    [100, 90],
    [55, 50],
    [20, 10],
    [12, 10]
  ])("takes the radius down from %d to %d", (from, to) => expect(stepValue(from, "down", RADIUS_STEPS)).toBe(to))

  it.each([
    [0, 1],
    [1, 2],
    [9, 10],
    [10, 15],
    [12, 15],
    [60, 65]
  ])("takes minutes up from %d to %d", (from, to) => expect(stepValue(from, "up", MINUTE_STEPS)).toBe(to))

  it.each([
    [65, 60],
    [15, 10],
    [12, 10],
    [10, 9],
    [2, 1]
  ])("takes minutes down from %d to %d", (from, to) => expect(stepValue(from, "down", MINUTE_STEPS)).toBe(to))
})
