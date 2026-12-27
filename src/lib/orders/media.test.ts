import { describe, expect, it } from "vitest";
import { argsOf, fail, fakeSupabase, hasCall, ok } from "@/test-utils/fake-supabase";
import {
  claimVideo,
  findExpiredMedia,
  linkMedia,
  listOrderMedia,
  removeMedia,
  startVideoUpload,
  storePhoto,
  VIDEO_MAX_BYTES,
} from "./media";

const CONTACT = "11111111-1111-4111-8111-111111111111";
const MEDIA = "22222222-2222-4222-8222-222222222222";
const ORDER = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-24T12:00:00Z");
const DAY_AGO = "2026-12-23T12:00:00.000Z";
const newId = () => MEDIA;

describe("startVideoUpload", () => {
  const video = { type: "video/quicktime", size: 30 * 1024 * 1024 };

  it("records the file and returns a one-time upload link", async () => {
    const { db, queries } = fakeSupabase([
      ok([]),
      ok(null),
      ok({ signedUrl: "https://storage/upload?token=t", token: "t", path: `${CONTACT}/${MEDIA}.mov` }),
    ]);
    expect(await startVideoUpload(db, CONTACT, video, NOW, newId)).toEqual({
      ok: true,
      mediaId: MEDIA,
      uploadUrl: "https://storage/upload?token=t",
    });

    const [recent, insert, link] = queries;
    expect(hasCall(recent, "eq", "contact_id", CONTACT)).toBe(true);
    expect(hasCall(recent, "is", "order_id", null)).toBe(true);
    expect(hasCall(recent, "gt", "created_at", DAY_AGO)).toBe(true);
    expect(argsOf(insert, "insert")).toEqual([
      { id: MEDIA, contact_id: CONTACT, kind: "video", path: `${CONTACT}/${MEDIA}.mov`, mime: "video/quicktime", size: video.size },
    ]);
    expect(link[0]).toEqual(["storage.createSignedUploadUrl", "order-media", `${CONTACT}/${MEDIA}.mov`]);
  });

  it("takes MP4, MOV and WebM only", async () => {
    const { db, queries } = fakeSupabase([]);
    expect(await startVideoUpload(db, CONTACT, { type: "video/x-msvideo", size: 1000 }, NOW, newId)).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(queries).toHaveLength(0);
  });

  it("takes up to 50 MB", async () => {
    const { db } = fakeSupabase([]);
    expect(await startVideoUpload(db, CONTACT, { type: "video/mp4", size: VIDEO_MAX_BYTES + 1 }, NOW, newId)).toEqual({
      ok: false,
      code: "too_large",
    });
    expect(await startVideoUpload(db, CONTACT, { type: "video/mp4", size: 0 }, NOW, newId)).toEqual({
      ok: false,
      code: "invalid",
    });
  });

  it("limits uploads without an order: storage is not a free file host", async () => {
    const recent = Array.from({ length: 5 }, (_, i) => ({ id: `m${i}` }));
    const { db, queries } = fakeSupabase([ok(recent)]);
    expect(await startVideoUpload(db, CONTACT, video, NOW, newId)).toEqual({ ok: false, code: "too_many" });
    expect(queries).toHaveLength(1);
  });

  it("throws when storage does not give a link", async () => {
    const { db } = fakeSupabase([ok([]), ok(null), fail()]);
    await expect(startVideoUpload(db, CONTACT, video, NOW, newId)).rejects.toBeTruthy();
  });
});

describe("claimVideo", () => {
  const row = { id: MEDIA, path: `${CONTACT}/${MEDIA}.mp4` };

  it("accepts an uploaded video of this contact that has no order yet", async () => {
    const { db, queries } = fakeSupabase([ok(row), ok({ size: 1000, contentType: "video/mp4" })]);
    expect(await claimVideo(db, CONTACT, MEDIA, NOW)).toBe(true);
    const [select, info] = queries;
    expect(hasCall(select, "eq", "id", MEDIA)).toBe(true);
    expect(hasCall(select, "eq", "contact_id", CONTACT)).toBe(true);
    expect(hasCall(select, "eq", "kind", "video")).toBe(true);
    expect(hasCall(select, "is", "order_id", null)).toBe(true);
    expect(hasCall(select, "gt", "created_at", DAY_AGO)).toBe(true);
    expect(info[0]).toEqual(["storage.info", "order-media", row.path]);
  });

  it("refuses an id that is not a uuid without asking the database", async () => {
    const { db, queries } = fakeSupabase([]);
    expect(await claimVideo(db, CONTACT, "x", NOW)).toBe(false);
    expect(queries).toHaveLength(0);
  });

  it("refuses someone else's, an attached or an old video", async () => {
    expect(await claimVideo(fakeSupabase([ok(null)]).db, CONTACT, MEDIA, NOW)).toBe(false);
  });

  it("refuses a video the browser has not uploaded", async () => {
    const { db } = fakeSupabase([ok(row), { data: null, error: { message: "Object not found" } }]);
    expect(await claimVideo(db, CONTACT, MEDIA, NOW)).toBe(false);
  });
});

describe("linkMedia", () => {
  it("attaches the video to the order once", async () => {
    const { db, queries } = fakeSupabase([ok(null)]);
    await linkMedia(db, MEDIA, ORDER);
    expect(argsOf(queries[0], "update")).toEqual([{ order_id: ORDER }]);
    expect(hasCall(queries[0], "eq", "id", MEDIA)).toBe(true);
    expect(hasCall(queries[0], "is", "order_id", null)).toBe(true);
  });
});

describe("storePhoto", () => {
  it("uploads the photo and records it with the order", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const { db, queries } = fakeSupabase([ok({ path: "p" }), ok(null)]);
    await storePhoto(db, CONTACT, ORDER, { bytes, type: "image/png" }, newId);

    const path = `${CONTACT}/${MEDIA}.png`;
    expect(queries[0][0]).toEqual(["storage.upload", "order-media", path, bytes, { contentType: "image/png" }]);
    expect(argsOf(queries[1], "insert")).toEqual([
      { id: MEDIA, contact_id: CONTACT, order_id: ORDER, kind: "photo", path, mime: "image/png", size: 3 },
    ]);
  });

  it("throws when storage refuses the file", async () => {
    const { db, queries } = fakeSupabase([fail()]);
    await expect(storePhoto(db, CONTACT, ORDER, { bytes: new Uint8Array([1]), type: "image/jpeg" }, newId)).rejects.toBeTruthy();
    expect(queries).toHaveLength(1);
  });
});

describe("listOrderMedia", () => {
  it("gives the files of the order", async () => {
    const rows = [{ kind: "video", path: "a.mp4", size: 1024 }];
    const { db, queries } = fakeSupabase([ok(rows)]);
    expect(await listOrderMedia(db, ORDER)).toEqual(rows);
    expect(hasCall(queries[0], "eq", "order_id", ORDER)).toBe(true);
  });
});

describe("media cleanup", () => {
  it("finds files without an order after a day and all files after 30 days", async () => {
    const orphan = { id: "m1", path: "a.mp4" };
    const old = { id: "m2", path: "b.png" };
    const { db, queries } = fakeSupabase([ok([orphan]), ok([old, orphan])]);
    expect(await findExpiredMedia(db, NOW)).toEqual([orphan, old]);

    expect(hasCall(queries[0], "is", "order_id", null)).toBe(true);
    expect(hasCall(queries[0], "lt", "created_at", DAY_AGO)).toBe(true);
    expect(hasCall(queries[1], "lt", "created_at", "2026-11-24T12:00:00.000Z")).toBe(true);
  });

  it("removes the files, then their rows", async () => {
    const { db, queries } = fakeSupabase([ok([]), ok(null)]);
    await removeMedia(db, [{ id: "m1", path: "a.mp4" }, { id: "m2", path: "b.png" }]);
    expect(queries[0][0]).toEqual(["storage.remove", "order-media", ["a.mp4", "b.png"]]);
    expect(hasCall(queries[1], "delete")).toBe(true);
    expect(argsOf(queries[1], "in")).toEqual(["id", ["m1", "m2"]]);
  });

  it("keeps the rows when storage refuses: the next sweep tries again", async () => {
    const { db, queries } = fakeSupabase([fail()]);
    await expect(removeMedia(db, [{ id: "m1", path: "a.mp4" }])).rejects.toBeTruthy();
    expect(queries).toHaveLength(1);
  });

  it("does nothing without files", async () => {
    const { db, queries } = fakeSupabase([]);
    await removeMedia(db, []);
    expect(queries).toHaveLength(0);
  });
});
