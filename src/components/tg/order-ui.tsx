import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

// Поля форм заказа в Mini App: карточка формы светлая, как форма заявки на сайте.

export const inputClass =
  "block w-full bg-transparent py-1 text-base text-[#1D1425] placeholder:text-[#1D1425]/50 focus:outline-none";
export const primaryButton =
  "inline-flex w-full items-center justify-center rounded-full bg-[#1D1425] px-6 py-3.5 text-[15px] font-medium text-[#F4EDE1] transition disabled:opacity-40";
export const secondaryButton =
  "inline-flex w-full items-center justify-center rounded-full border border-[#1D1425]/30 px-6 py-3.5 text-[15px] font-medium transition";

/** «2026-11-10T14:30» → «10.11.2026, 14:30». Время уже пражское: в форме его так и вводят. */
export function formatLocal(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}, ${match[4]}:${match[5]}` : value;
}

export function invalidProps(error: string | null | undefined, field: string) {
  return error ? { "aria-invalid": true, "aria-describedby": `${field}-error` } : {};
}

export function Legend({ required, children }: { required?: boolean; children: ReactNode }) {
  return (
    <legend className="mb-2 text-[13px] text-[#1D1425]/70">
      {children}
      {required && <RequiredMark />}
    </legend>
  );
}

export function RequiredMark() {
  return (
    <>
      <span aria-hidden className="ml-0.5 text-[#925AF4]">*</span>
      <span className="sr-only"> (обязательно)</span>
    </>
  );
}

export function ErrorText({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1.5 text-sm text-[#B3261E]">
      {children}
    </p>
  );
}

export function Field({
  label,
  htmlFor,
  required,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-[13px] text-[#1D1425]/70">
        {label}
        {required && <RequiredMark />}
      </label>
      <div
        className={`mt-1 border-b transition ${
          error ? "border-[#B3261E]" : "border-[#1D1425]/25 focus-within:border-[#925AF4]"
        }`}
      >
        {children}
      </div>
      {error && <ErrorText id={`${htmlFor}-error`}>{error}</ErrorText>}
    </div>
  );
}

export function Choice({
  name,
  value,
  checked,
  onChange,
  title,
  detail,
  Icon,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  detail?: string;
  Icon?: LucideIcon;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-[4px] border px-3 py-3 transition has-[:focus-visible]:shadow-[0_0_0_2px_#925AF4] ${
        checked ? "border-[#925AF4] bg-[#E3D8F2]" : "border-[#1D1425]/15"
      }`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        className="mt-1 shrink-0 accent-[#925AF4]"
      />
      {Icon && <Icon size={18} aria-hidden className="mt-0.5 shrink-0 text-[#1D1425]/70" />}
      <span className="min-w-0">
        <span className="block text-base leading-snug">{title}</span>
        {detail && <span className="block text-[13px] text-[#1D1425]/70">{detail}</span>}
      </span>
    </label>
  );
}
