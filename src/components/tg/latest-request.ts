// Server Actions Next выполняет строго по одному: каждый запрос ждёт все прежние. Если слать расчёт
// цены на каждую правку времени, очередь растёт, и цену по последнему времени клиент ждёт дольше
// всех. Здесь на сервере не больше одного запроса; пока он идёт, ждёт только последний новый.

export type LatestRequest<I, R> = {
  /** Запрос; `done` вызывается, только если за это время не пришёл более новый. */
  (input: I, done: (result: R) => void): void;
  /** Забыть ждущий и идущий запросы: их ответы не нужны. */
  cancel: () => void;
};

/** `onError` — ответ на упавший запрос; без него упавший запрос молча пропускается. */
export function latestRequest<I, R>(run: (input: I) => Promise<R>, onError?: (error: unknown) => R): LatestRequest<I, R> {
  let generation = 0;
  let busy = false;
  let next: { id: number; input: I; done: (result: R) => void } | null = null;

  async function drain() {
    if (busy) return;
    busy = true;
    try {
      while (next) {
        const job = next;
        next = null;
        let result: R;
        try {
          result = await run(job.input);
        } catch (error) {
          if (!onError) continue;
          result = onError(error);
        }
        if (job.id === generation) job.done(result);
      }
    } finally {
      busy = false;
    }
  }

  const ask = ((input: I, done: (result: R) => void) => {
    next = { id: ++generation, input, done };
    void drain();
  }) as LatestRequest<I, R>;
  ask.cancel = () => {
    generation++;
    next = null;
  };
  return ask;
}
