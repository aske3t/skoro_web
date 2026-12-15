import { describe, expect, it } from "vitest";
import { isAdmin, parseAdminIds, staffRole } from "./permissions";

describe("parseAdminIds", () => {
  it("parses a comma-separated list with spaces", () => {
    expect([...parseAdminIds(" 111, 222 ,333")]).toEqual([111, 222, 333]);
  });

  it("skips junk, empty and non-positive entries", () => {
    expect([...parseAdminIds("abc,,0,-5,12x,444")]).toEqual([444]);
  });

  it("returns an empty set for unset env", () => {
    expect(parseAdminIds(undefined).size).toBe(0);
    expect(parseAdminIds("").size).toBe(0);
  });
});

describe("isAdmin", () => {
  it("allows listed ids only", () => {
    expect(isAdmin(111, "111,222")).toBe(true);
    expect(isAdmin(333, "111,222")).toBe(false);
  });

  it("denies everyone when the list is empty or user is unknown", () => {
    expect(isAdmin(111, undefined)).toBe(false);
    expect(isAdmin(undefined, "111")).toBe(false);
  });
});

describe("staffRole", () => {
  it("tells admins, couriers and strangers apart", () => {
    expect(staffRole(1, "1,2", "3")).toBe("admin");
    expect(staffRole(3, "1,2", "3, 4")).toBe("courier");
    expect(staffRole(4, "1,2", "3, 4")).toBe("courier");
    expect(staffRole(5, "1,2", "3")).toBeNull();
    expect(staffRole(undefined, "1", "1")).toBeNull();
  });

  it("lets admin rights win when an id is on both lists", () => {
    expect(staffRole(1, "1", "1")).toBe("admin");
  });

  it("copes with missing lists", () => {
    expect(staffRole(3, undefined, undefined)).toBeNull();
    expect(staffRole(3, undefined, "3")).toBe("courier");
  });
});
