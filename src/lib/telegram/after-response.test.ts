import { afterEach, describe, expect, it, vi } from "vitest";

const after = vi.fn();
vi.mock("next/server", () => ({ after: (work: () => unknown) => after(work) }));

import { afterResponse } from "./after-response";

afterEach(() => vi.clearAllMocks());

describe("afterResponse", () => {
  it("hands the work to Next to run after the answer", async () => {
    const work = vi.fn(async () => {});
    await afterResponse(work);
    expect(after).toHaveBeenCalledWith(work);
    expect(work).not.toHaveBeenCalled();
  });

  it("runs the work right away outside a Next request (local polling)", async () => {
    after.mockImplementation(() => {
      throw new Error("`after` was called outside a request scope");
    });
    const work = vi.fn(async () => {});
    await afterResponse(work);
    expect(work).toHaveBeenCalledTimes(1);
  });
});
