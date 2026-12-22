import { describe, expect, it } from "vitest";
import { latestRequest } from "./latest-request";

/** Ответ сервера, который тест отпускает сам. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("latestRequest", () => {
  it("runs one request at a time and skips those overtaken while waiting", async () => {
    const calls: { input: string; answer: ReturnType<typeof deferred<string>> }[] = [];
    const results: string[] = [];
    const ask = latestRequest((input: string) => {
      const answer = deferred<string>();
      calls.push({ input, answer });
      return answer.promise;
    });

    ask("10:00", (r) => results.push(r));
    ask("11:00", (r) => results.push(r));
    ask("12:00", (r) => results.push(r));
    // Пока считается первое, второе и третье ждут; второе устарело и не уйдёт на сервер.
    expect(calls.map((c) => c.input)).toEqual(["10:00"]);

    calls[0].answer.resolve("цена 10");
    await tick();
    expect(calls.map((c) => c.input)).toEqual(["10:00", "12:00"]);
    calls[1].answer.resolve("цена 12");
    await tick();
    // Ответ по устаревшему времени не показывается.
    expect(results).toEqual(["цена 12"]);
  });

  it("drops the answer of a request overtaken while it was running", async () => {
    const answers: ReturnType<typeof deferred<string>>[] = [];
    const results: string[] = [];
    const ask = latestRequest(() => {
      const answer = deferred<string>();
      answers.push(answer);
      return answer.promise;
    });

    ask("a", (r) => results.push(r));
    ask("b", (r) => results.push(r));
    answers[0].resolve("A");
    await tick();
    answers[1].resolve("B");
    await tick();
    expect(results).toEqual(["B"]);
  });

  it("forgets a request that was cancelled", async () => {
    const results: string[] = [];
    const ask = latestRequest(async (input: string) => input);
    ask("a", (r) => results.push(r));
    ask.cancel();
    await tick();
    expect(results).toEqual([]);
  });

  it("gives an error answer for a failed request and keeps working", async () => {
    const results: string[] = [];
    const ask = latestRequest(async (input: string) => {
      if (input === "bad") throw new Error("network");
      return input;
    }, () => "ошибка");
    ask("bad", (r) => results.push(r));
    await tick();
    ask("good", (r) => results.push(r));
    await tick();
    expect(results).toEqual(["ошибка", "good"]);
  });
});
