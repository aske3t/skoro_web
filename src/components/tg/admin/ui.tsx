import type { ReactNode } from "react";

// Вид админки — из темы Telegram, как у самого приложения: запасные цвета — светлая тема.
export const cardClass = "rounded-2xl bg-[var(--tg-theme-secondary-bg-color,#f1f1f4)]";
export const hintClass = "text-[var(--tg-theme-hint-color,#707579)]";
export const linkClass = "text-[var(--tg-theme-link-color,#2481cc)]";
export const focusClass =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tg-theme-link-color,#2481cc)]";
const dangerClass = "text-[var(--tg-theme-destructive-text-color,#b3261e)]";

export function Hint({ children }: { children: ReactNode }) {
  return <p className={hintClass}>{children}</p>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <p role="alert">{children}</p>;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-[17px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Статус, отличный от обычного: «заблокирован», «отключена». */
export function StatusMark({ children }: { children: ReactNode }) {
  return <span className={`text-sm font-medium ${dangerClass}`}>{children}</span>;
}
