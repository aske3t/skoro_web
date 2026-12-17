import type { ReactNode } from "react";

// Вид админки — из темы Telegram, как у самого приложения: запасные цвета — светлая тема.
export const cardClass = "rounded-2xl bg-[var(--tg-theme-secondary-bg-color,#f1f1f4)]";
export const hintClass = "text-[var(--tg-theme-hint-color,#707579)]";
export const linkClass = "text-[var(--tg-theme-link-color,#2481cc)]";
export const focusClass =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tg-theme-link-color,#2481cc)]";
export const dangerClass = "text-[var(--tg-theme-destructive-text-color,#b3261e)]";

export const primaryButton = `flex w-full items-center justify-center rounded-full bg-[var(--tg-theme-button-color,#2481cc)] px-6 py-3 text-[15px] font-medium text-[var(--tg-theme-button-text-color,#ffffff)] disabled:opacity-50 ${focusClass}`;
export const secondaryButton = `flex w-full items-center justify-center rounded-full border border-[var(--tg-theme-section-separator-color,rgba(127,127,127,0.35))] px-6 py-3 text-[15px] font-medium disabled:opacity-50 ${focusClass}`;
export const textButton = `rounded py-1 text-left text-[15px] disabled:opacity-50 ${linkClass} ${focusClass}`;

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
