import type { ReactNode } from "react";
import type { ClientFieldErrorCode } from "@/lib/clients/constants";
import { cardClass, dangerClass, focusClass, hintClass } from "./ui";

const ERROR_TEXT: Record<ClientFieldErrorCode, string> = {
  required: "Заполните это поле.",
  invalid: "Проверьте значение.",
  too_long: "Слишком длинное значение.",
};

type FieldKind = "text" | "phone" | "email" | "ico" | "price";

const INVALID_TEXT: Record<FieldKind, string> = {
  text: ERROR_TEXT.invalid,
  phone: "Проверьте номер: например, +420 777 123 456.",
  email: "Проверьте email.",
  ico: "Проверьте IČO: 8 цифр, контрольная должна сойтись.",
  price: "Цена — число: 220 или 220,50.",
};

const INPUT_PROPS: Record<FieldKind, { type: string; inputMode?: "numeric" | "decimal" | "tel" | "email" }> = {
  text: { type: "text" },
  phone: { type: "tel", inputMode: "tel" },
  email: { type: "email", inputMode: "email" },
  ico: { type: "text", inputMode: "numeric" },
  price: { type: "text", inputMode: "decimal" },
};

export const inputClass = `block w-full px-4 py-3 text-base placeholder:text-[var(--tg-theme-hint-color,#707579)] ${cardClass} ${focusClass}`;
const invalidClass = "outline outline-1 outline-[var(--tg-theme-destructive-text-color,#b3261e)]";

/** Поле формы админки. `name` — путь поля, как в ошибках сервера: `contacts.0.phone`. */
export function TextField({
  name,
  label,
  value,
  onChange,
  onBlur,
  error,
  kind = "text",
  optional,
  hint,
  placeholder,
  maxLength,
  multiline,
  autoFocus,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  error?: ClientFieldErrorCode;
  kind?: FieldKind;
  optional?: boolean;
  hint?: ReactNode;
  placeholder?: string;
  maxLength?: number;
  multiline?: boolean;
  /** Для поля, которое открылось по нажатию: фокус сразу в нём. */
  autoFocus?: boolean;
}) {
  const errorId = `${name}-error`;
  const hintId = `${name}-hint`;
  const shared = {
    id: name,
    name,
    value,
    onBlur,
    placeholder,
    maxLength,
    autoFocus,
    autoComplete: "off",
    "aria-invalid": error ? true : undefined,
    "aria-describedby": [error && errorId, hint && hintId].filter(Boolean).join(" ") || undefined,
    className: error ? `${inputClass} ${invalidClass}` : inputClass,
  };
  return (
    <div>
      <label htmlFor={name} className="mb-1 block text-sm">
        {label}
        {optional && <span className={hintClass}> · необязательно</span>}
      </label>
      {multiline ? (
        <textarea {...shared} rows={3} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...shared} {...INPUT_PROPS[kind]} onChange={(e) => onChange(e.target.value)} />
      )}
      {error && <FieldError id={errorId}>{error === "invalid" ? INVALID_TEXT[kind] : ERROR_TEXT[error]}</FieldError>}
      {hint && (
        <div id={hintId} className={`mt-1 text-sm ${hintClass}`}>
          {hint}
        </div>
      )}
    </div>
  );
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className={`mt-1 text-sm ${dangerClass}`}>
      {children}
    </p>
  );
}

/** Несколько независимых галочек под одним заголовком. `name` — путь поля для ошибок сервера. */
export function CheckGroup({
  name,
  label,
  options,
  error,
  errorText,
}: {
  name: string;
  label: string;
  options: readonly { label: string; checked: boolean; onChange: (checked: boolean) => void }[];
  error?: ClientFieldErrorCode;
  errorText: string;
}) {
  const errorId = `${name}-error`;
  return (
    <fieldset aria-describedby={error ? errorId : undefined}>
      <legend className="mb-1 text-sm">{label}</legend>
      <div className={`divide-y divide-[var(--tg-theme-section-separator-color,rgba(127,127,127,0.25))] px-4 ${cardClass}`}>
        {options.map((option) => (
          <label key={option.label} className="flex cursor-pointer items-center gap-3 py-3 text-[15px]">
            <input
              type="checkbox"
              name={name}
              checked={option.checked}
              onChange={(e) => option.onChange(e.target.checked)}
              aria-invalid={error ? true : undefined}
              className={`h-5 w-5 shrink-0 accent-[var(--tg-theme-button-color,#2481cc)] ${focusClass}`}
            />
            {option.label}
          </label>
        ))}
      </div>
      {error && <FieldError id={errorId}>{errorText}</FieldError>}
    </fieldset>
  );
}

/** Выбор одного из двух значений. */
export function Segmented<T extends string>({
  name,
  label,
  value,
  options,
  onChange,
}: {
  name: string;
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm">{label}</legend>
      <div className={`flex gap-1 p-1 ${cardClass}`}>
        {options.map((option) => (
          <label
            key={option.value}
            className={`flex-1 cursor-pointer rounded-xl px-3 py-2 text-center text-[15px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--tg-theme-link-color,#2481cc)] ${
              option.value === value ? "bg-[var(--tg-theme-bg-color,#ffffff)] font-medium" : hintClass
            }`}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
