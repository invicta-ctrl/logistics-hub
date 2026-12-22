import { afterEach, describe, expect, it } from "vitest";
import { consumeInitialPainted, setInitialPainted } from "../src/app/initialPainted";

afterEach(() => setInitialPainted(undefined));

describe("the deferred initial-paint marker", () => {
  it("is consumed when the first mounted route differs from the prepainted route", () => {
    setInitialPainted("/");
    expect(consumeInitialPainted("/lending")).toBe(false);
    expect(consumeInitialPainted("/")).toBe(false);
  });

  it("skips only the first mount of the route that was already painted", () => {
    setInitialPainted("/lending");
    expect(consumeInitialPainted("/lending")).toBe(true);
    expect(consumeInitialPainted("/lending")).toBe(false);
  });
});
