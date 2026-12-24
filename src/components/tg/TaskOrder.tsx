"use client";

import { CalendarClock, Hourglass, Plus, Trash2, Video, X, Zap } from "lucide-react";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import {
  startOrderVideoUpload,
  submitOptionOrder,
  type OrderFormData,
  type SubmitOrderState,
} from "@/app/tg/actions";
import { AddressInput } from "@/components/sections/AddressInput";
import { PhotoField } from "@/components/sections/PhotoField";
import {
  POINT_CONTACT_MAX,
  routePointLabel,
  TASK_LABELS as LABEL,
  TASK_TEXT_MAX,
  VEHICLE_LABEL,
  VEHICLES,
  type TaskTimeMode,
  type Vehicle,
} from "@/lib/options/forms/constants";
import { suggestedPragueLocal } from "@/lib/orders/prague-time";
import type { DoneResult } from "./OrderApp";
import {
  Choice,
  ErrorText,
  Field,
  formatLocal,
  inputClass,
  invalidProps,
  Legend,
  primaryButton,
  secondaryButton,
} from "./order-ui";
import {
  addPoint,
  fieldId,
  missingFields,
  newPoint,
  removePoint,
  routeJson,
  type RoutePointState,
  type TaskFormState,
} from "./task-form";
import { uploadVideo, VIDEO_ACCEPT, VIDEO_MAX_MB, VIDEO_TYPES, type VideoUpload } from "./video-upload";

// Форма «Задача» (P-62): описание работы, маршрут из точек, машины, время, фото и видео.
// Цены нет: её назначит менеджер, клиент подтвердит в чате с ботом.

const PAYMENT_LABEL: Record<string, string> = {
  invoice: "по счёту",
  cash: "наличными",
};

const ERROR_TEXT: Record<string, string> = {
  required: "Заполните это поле.",
  invalid: "Проверьте значение.",
  too_long: "Слишком длинное значение.",
  past: "Это время уже прошло: укажите другое.",
};

/** Текст ошибки по ключу поля: у точки маршрута — по последней части ключа (`route.1.address`). */
const FIELD_TEXT: Record<string, Partial<Record<string, string>>> = {
  task: { required: "Опишите, что нужно сделать." },
  address: { required: "Укажите адрес." },
  locationId: { invalid: "Эта точка недоступна: выберите другую." },
  timeAt: { required: "Укажите дату и время.", invalid: "Проверьте дату и время." },
  vehicles: { required: "Выберите машину.", invalid: "Выберите машину из списка." },
  route: { required: "Добавьте хотя бы один адрес.", invalid: "Маршрут не читается: обновите форму." },
  photo: { invalid: "Подходят только фото JPG, PNG или WebP.", too_large: "Фото слишком большое: не более 4 МБ." },
  video: { not_found: "Видео не загрузилось: выберите его заново." },
};

const FORM_ERROR_TEXT: Record<string, string> = {
  unauthorized: "Сессия устарела. Закройте форму и откройте её заново из бота.",
  not_linked: "Этот Telegram больше не подключён. Попросите у менеджера ссылку-приглашение.",
  client_inactive: "Заказы для вашей компании сейчас недоступны. Свяжитесь с менеджером.",
  option_unavailable: "Эта услуга сейчас недоступна. Нажмите «Новый заказ» в боте заново.",
  server_error: "Не удалось отправить заказ. Попробуйте ещё раз.",
};

const VIDEO_ERROR_TEXT: Record<string, string> = {
  invalid: "Подходят видео MP4, MOV или WebM.",
  too_large: `Видео слишком большое: не более ${VIDEO_MAX_MB} МБ. Снимите покороче.`,
  too_many: "Слишком много загрузок за сутки. Отправьте задачу без видео или попробуйте завтра.",
  upload: "Видео не загрузилось. Проверьте интернет и попробуйте ещё раз.",
  server_error: "Не удалось начать загрузку. Попробуйте ещё раз.",
};

const TIME_CHOICES: { mode: TaskTimeMode; title: string; Icon: typeof Zap }[] = [
  { mode: "asap", title: "Как можно скорее", Icon: Zap },
  { mode: "at", title: "Ко времени", Icon: CalendarClock },
  { mode: "by", title: "До срока", Icon: Hourglass },
];

function errorText(key: string, code: string): string {
  const field = key.split(".").pop() ?? key;
  return FIELD_TEXT[field]?.[code] ?? ERROR_TEXT[code] ?? ERROR_TEXT.invalid;
}

function timeText(mode: TaskTimeMode, at: string): string {
  if (mode === "asap") return LABEL.asap;
  return `${LABEL[mode]} ${formatLocal(at)}`;
}

type VideoState =
  | { status: "empty" }
  | { status: "uploading"; name: string; share: number }
  | { status: "done"; name: string; mediaId: string }
  | { status: "error"; code: string };

let pointCounter = 0;
const nextKey = () => `p${++pointCounter}`;

export function TaskOrder({
  form,
  initData,
  clientOptionId,
  onDone,
}: {
  form: OrderFormData;
  initData: string;
  clientOptionId: string;
  onDone: (result: DoneResult) => void;
}) {
  const { locations } = form;
  const formRef = useRef<HTMLFormElement>(null);
  const [step, setStep] = useState<"form" | "summary">("form");
  const [state, setState] = useState<TaskFormState>(() => ({
    task: "",
    // Одна точка у клиента — скорее всего, откуда всё начинается.
    points: [newPoint(nextKey(), locations.length === 1 ? locations[0].id : ""), newPoint(nextKey())],
    vehicles: [],
    timeMode: "asap",
    timeAt: "",
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [summary, setSummary] = useState<[string, string][]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [video, setVideo] = useState<VideoState>({ status: "empty" });
  const uploadRef = useRef<VideoUpload | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => () => uploadRef.current?.abort(), []);

  const videoBusy = video.status === "uploading";

  function clearErrors(...keys: string[]) {
    setErrors((prev) => {
      if (!keys.some((key) => key in prev)) return prev;
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    });
    setFormError(null);
  }

  function update(change: Partial<TaskFormState>, ...cleared: string[]) {
    setState((prev) => ({ ...prev, ...change }));
    clearErrors(...cleared);
  }

  function updatePoint(i: number, change: Partial<RoutePointState>, ...cleared: string[]) {
    setState((prev) => ({ ...prev, points: prev.points.map((point, j) => (j === i ? { ...point, ...change } : point)) }));
    clearErrors(...cleared.map((field) => `route.${i}.${field}`), "route");
  }

  function focusFirst(fieldErrors: Record<string, string>) {
    const first = Object.keys(fieldErrors)[0];
    setTimeout(() => {
      const target = first && formRef.current?.querySelector<HTMLElement>(`#${fieldId(first)}`);
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.focus({ preventScroll: true });
    }, 0);
  }

  function showErrors(fieldErrors: Record<string, string>) {
    setErrors(fieldErrors);
    setStep("form");
    focusFirst(fieldErrors);
  }

  async function pickVideo(file: File | undefined) {
    uploadRef.current?.abort();
    uploadRef.current = null;
    clearErrors("video");
    if (!file) {
      setVideo({ status: "empty" });
      return;
    }
    if (!VIDEO_TYPES.includes(file.type)) return setVideo({ status: "error", code: "invalid" });
    if (file.size > VIDEO_MAX_MB * 1024 * 1024) return setVideo({ status: "error", code: "too_large" });

    setVideo({ status: "uploading", name: file.name, share: 0 });
    try {
      const link = await startOrderVideoUpload(initData, clientOptionId, { type: file.type, size: file.size });
      if (link.status !== "ok") {
        setVideo({ status: "error", code: link.code in VIDEO_ERROR_TEXT ? link.code : "server_error" });
        return;
      }
      const upload = uploadVideo(link.uploadUrl, file, (share) =>
        setVideo((prev) => (prev.status === "uploading" ? { ...prev, share } : prev)),
      );
      uploadRef.current = upload;
      await upload.done;
      if (uploadRef.current !== upload) return; // выбрали другое видео
      uploadRef.current = null;
      setVideo({ status: "done", name: file.name, mediaId: link.mediaId });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setVideo({ status: "error", code: "upload" });
    }
  }

  function goToSummary() {
    const missing = missingFields(state);
    if (Object.keys(missing).length > 0) {
      showErrors(missing);
      return;
    }
    const point = (p: RoutePointState) => {
      const location = locations.find((l) => l.id === p.locationId);
      const place = location ? `${location.name}, ${location.address}` : p.address.trim();
      const time = p.ownTime ? timeText(p.timeMode, p.timeAt) : null;
      return [place, p.contact.trim(), time].filter(Boolean).join(" · ");
    };
    const lines: [string, string][] = [
      [LABEL.task, state.task.trim()],
      ...state.points.map((p, i): [string, string] => [routePointLabel(i, state.points.length), point(p)]),
      [LABEL.time, timeText(state.timeMode, state.timeAt).replace(/^./, (c) => c.toUpperCase())],
      [LABEL.vehicles, state.vehicles.map((v) => VEHICLE_LABEL[v]).join(", ")],
    ];
    const photo = formRef.current && new FormData(formRef.current).get("photo");
    if (photo instanceof File && photo.size > 0) lines.push([LABEL.photo, "приложено"]);
    if (video.status === "done") lines.push([LABEL.video, "приложено"]);
    lines.push(
      ["Оплата", PAYMENT_LABEL[form.paymentMethod] ?? form.paymentMethod],
      ["Цена", "назначит менеджер — пришлём в чат на подтверждение"],
    );
    setSummary(lines);
    setFormError(null);
    setStep("summary");
    window.scrollTo({ top: 0 });
  }

  function showSubmitError(result: Extract<SubmitOrderState, { status: "error" }>) {
    const fieldErrors = result.fieldErrors ?? {};
    if (fieldErrors.video) setVideo({ status: "empty" });
    if (result.code === "validation" && Object.keys(fieldErrors).length > 0) {
      showErrors(fieldErrors);
      return;
    }
    setFormError(result.code in FORM_ERROR_TEXT ? result.code : "server_error");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === "form") {
      goToSummary();
      return;
    }
    if (pending) return;

    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      let result: SubmitOrderState;
      try {
        result = await submitOptionOrder(data);
      } catch {
        result = { status: "error", code: "server_error" };
      }
      if (result.status === "ok") onDone(result);
      else showSubmitError(result);
    });
  }

  const errorOf = (key: string) => (errors[key] ? errorText(key, errors[key]) : undefined);

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="rounded-[6px] bg-[#EFE9F6] px-4 py-5 text-[#1D1425] shadow-sm [color-scheme:light]"
    >
      <input type="hidden" name="initData" value={initData} />
      <input type="hidden" name="clientOptionId" value={clientOptionId} />
      <input type="hidden" name="route" value={routeJson(state.points)} />
      <input type="hidden" name="vehicles" value={state.vehicles.join(",")} />
      <input type="hidden" name="videoId" value={video.status === "done" ? video.mediaId : ""} />

      <div hidden={step !== "form"} className="space-y-6">
        <Field label={LABEL.task} htmlFor="task" required error={errorOf("task")}>
          <textarea
            id="task"
            name="task"
            rows={4}
            maxLength={TASK_TEXT_MAX}
            value={state.task}
            onChange={(event) => update({ task: event.target.value }, "task")}
            placeholder="Что нужно сделать: забрать, собрать, отвезти, подождать"
            className={`${inputClass} resize-y`}
            {...invalidProps(errors.task, "task")}
          />
        </Field>

        <fieldset>
          <Legend required>{LABEL.route}</Legend>
          {errors.route && <ErrorText id="route-error">{errorText("route", errors.route)}</ErrorText>}
          <ol className="space-y-4">
            {state.points.map((point, i) => (
              <RoutePoint
                key={point.key}
                index={i}
                count={state.points.length}
                point={point}
                locations={locations}
                errors={errors}
                onChange={(change, ...cleared) => updatePoint(i, change, ...cleared)}
                onRemove={() => update({ points: removePoint(state.points, point.key) }, "route")}
              />
            ))}
          </ol>
          {state.points.length < 10 && (
            <button
              type="button"
              onClick={() => update({ points: addPoint(state.points, newPoint(nextKey())) })}
              className="mt-3 inline-flex items-center gap-1.5 text-[15px] font-medium text-[#925AF4]"
            >
              <Plus size={18} aria-hidden /> Добавить точку
            </button>
          )}
        </fieldset>

        <fieldset aria-describedby={errors.vehicles ? "vehicles-error" : undefined}>
          <Legend required>{LABEL.vehicles}</Legend>
          <div id="vehicles" tabIndex={-1} className="grid grid-cols-2 gap-2">
            {VEHICLES.map((vehicle) => (
              <VehicleChoice
                key={vehicle}
                vehicle={vehicle}
                checked={state.vehicles.includes(vehicle)}
                onChange={(on) =>
                  update(
                    { vehicles: on ? [...state.vehicles, vehicle] : state.vehicles.filter((v) => v !== vehicle) },
                    "vehicles",
                  )
                }
              />
            ))}
          </div>
          {errors.vehicles && <ErrorText id="vehicles-error">{errorText("vehicles", errors.vehicles)}</ErrorText>}
        </fieldset>

        <TimeFields
          name="timeMode"
          idPrefix="timeAt"
          label={LABEL.time}
          mode={state.timeMode}
          at={state.timeAt}
          error={errorOf("timeAt")}
          onMode={(timeMode) =>
            update({ timeMode, timeAt: timeMode === "asap" ? state.timeAt : state.timeAt || suggestedPragueLocal(new Date()) }, "timeAt")
          }
          onAt={(timeAt) => update({ timeAt }, "timeAt")}
          hint="Для отдельной точки можно задать своё время."
        />

        <PhotoField serverError={errorOf("photo")} onBusyChange={setPhotoBusy} />

        <VideoField video={video} error={errorOf("video")} onPick={pickVideo} />

        <p className="text-[15px]">
          Оплата: <span className="font-medium">{PAYMENT_LABEL[form.paymentMethod] ?? form.paymentMethod}</span>
        </p>

        <div className="border-t border-[#1D1425]/15 pt-4">
          <p className="text-[15px] text-[#1D1425]/70">Цену назначит менеджер и пришлёт в чат на подтверждение.</p>
          {formError && <FormError code={formError} />}
          <button type="submit" disabled={photoBusy || videoBusy} className={`mt-4 ${primaryButton}`}>
            {photoBusy ? "Обрабатываем фото…" : videoBusy ? "Загружаем видео…" : "Далее"}
          </button>
        </div>
      </div>

      <div hidden={step !== "summary"}>
        <h2 className="text-lg font-semibold">Проверьте задачу</h2>
        <dl className="mt-3 divide-y divide-[#1D1425]/10">
          {summary.map(([label, value], i) => (
            <div key={`${label}-${i}`} className="py-2.5">
              <dt className="text-[13px] text-[#1D1425]/70">{label}</dt>
              <dd className="whitespace-pre-wrap break-words text-base">{value}</dd>
            </div>
          ))}
        </dl>
        {formError && <FormError code={formError} />}
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setStep("form");
              setFormError(null);
            }}
            className={secondaryButton}
          >
            Изменить
          </button>
          <button type="submit" disabled={pending} aria-busy={pending} className={primaryButton}>
            {pending ? "Отправляем…" : "Отправить"}
          </button>
        </div>
      </div>
    </form>
  );
}

/** Точка маршрута: точка клиента или адрес, кто встретит и, при желании, своё время. */
function RoutePoint({
  index,
  count,
  point,
  locations,
  errors,
  onChange,
  onRemove,
}: {
  index: number;
  count: number;
  point: RoutePointState;
  locations: OrderFormData["locations"];
  errors: Record<string, string>;
  onChange: (change: Partial<RoutePointState>, ...cleared: string[]) => void;
  onRemove: () => void;
}) {
  const key = (field: string) => `route.${index}.${field}`;
  const id = (field: string) => fieldId(key(field));
  const error = (field: string) => (errors[key(field)] ? errorText(key(field), errors[key(field)]) : undefined);
  const label = routePointLabel(index, count);

  return (
    <li className="space-y-3 rounded-[4px] border border-[#1D1425]/15 px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[15px] font-medium">{label}</p>
        {count > 1 && (
          <button type="button" onClick={onRemove} aria-label={`Убрать: ${label}`} className="p-1 text-[#1D1425]/60">
            <Trash2 size={18} aria-hidden />
          </button>
        )}
      </div>

      {locations.length > 0 && (
        <Field label="Точка" htmlFor={id("locationId")} error={error("locationId")}>
          <select
            id={id("locationId")}
            value={point.locationId}
            onChange={(event) => onChange({ locationId: event.target.value }, "locationId", "address")}
            className={`${inputClass} appearance-auto`}
            {...invalidProps(errors[key("locationId")], id("locationId"))}
          >
            <option value="">Другой адрес</option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name} — {location.address}
              </option>
            ))}
          </select>
        </Field>
      )}

      {!point.locationId && (
        <Field label="Адрес" htmlFor={id("address")} required error={error("address")}>
          <AddressInput
            id={id("address")}
            defaultValue={point.address}
            onValueChange={(address) => onChange({ address }, "address")}
            className={inputClass}
            invalidProps={invalidProps(errors[key("address")], id("address"))}
          />
        </Field>
      )}

      <Field label="Кто встретит, телефон" htmlFor={id("contact")} error={error("contact")}>
        <input
          id={id("contact")}
          type="text"
          autoComplete="off"
          maxLength={POINT_CONTACT_MAX}
          value={point.contact}
          onChange={(event) => onChange({ contact: event.target.value }, "contact")}
          className={inputClass}
        />
      </Field>

      <label className="flex items-center gap-2 text-[15px]">
        <input
          type="checkbox"
          checked={point.ownTime}
          onChange={(event) =>
            onChange(
              {
                ownTime: event.target.checked,
                timeMode: point.timeMode === "asap" && event.target.checked ? "at" : point.timeMode,
                timeAt: point.timeAt || suggestedPragueLocal(new Date()),
              },
              "timeAt",
              "timeMode",
            )
          }
          className="accent-[#925AF4]"
        />
        Своё время для этой точки
      </label>
      {point.ownTime && (
        <TimeFields
          name={`point-${point.key}-time`}
          idPrefix={id("timeAt")}
          label={`Когда — ${label.toLowerCase()}`}
          mode={point.timeMode}
          at={point.timeAt}
          error={error("timeAt") ?? error("timeMode")}
          onMode={(timeMode) => onChange({ timeMode, timeAt: point.timeAt || suggestedPragueLocal(new Date()) }, "timeAt", "timeMode")}
          onAt={(timeAt) => onChange({ timeAt }, "timeAt")}
        />
      )}
    </li>
  );
}

/** Как можно скорее, ко времени или до срока. Дата — по Праге, как в форме доставки. */
function TimeFields({
  name,
  idPrefix,
  label,
  mode,
  at,
  error,
  onMode,
  onAt,
  hint,
}: {
  name: string;
  idPrefix: string;
  label: string;
  mode: TaskTimeMode;
  at: string;
  error?: string;
  onMode: (mode: TaskTimeMode) => void;
  onAt: (at: string) => void;
  hint?: string;
}) {
  return (
    <fieldset>
      <Legend>{label}</Legend>
      <div className="space-y-2">
        {TIME_CHOICES.map(({ mode: value, title, Icon }) => (
          <Choice key={value} name={name} value={value} checked={mode === value} onChange={() => onMode(value)} title={title} Icon={Icon} />
        ))}
      </div>
      {mode !== "asap" ? (
        <div className="mt-3">
          <Field label="Дата и время по Праге" htmlFor={idPrefix} required error={error}>
            <input
              id={idPrefix}
              name={name === "timeMode" ? "timeAt" : undefined}
              type="datetime-local"
              value={at}
              onChange={(event) => onAt(event.target.value)}
              className={inputClass}
              {...invalidProps(error, idPrefix)}
            />
          </Field>
        </div>
      ) : (
        error && <ErrorText id={`${idPrefix}-error`}>{error}</ErrorText>
      )}
      {hint && <p className="mt-2 text-[13px] text-[#1D1425]/70">{hint}</p>}
    </fieldset>
  );
}

function VehicleChoice({ vehicle, checked, onChange }: { vehicle: Vehicle; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label
      className={`flex cursor-pointer items-center gap-3 rounded-[4px] border px-3 py-3 transition has-[:focus-visible]:shadow-[0_0_0_2px_#925AF4] ${
        checked ? "border-[#925AF4] bg-[#E3D8F2]" : "border-[#1D1425]/15"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="shrink-0 accent-[#925AF4]"
      />
      <span className="text-base">{VEHICLE_LABEL[vehicle].replace(/^./, (c) => c.toUpperCase())}</span>
    </label>
  );
}

/** Видео грузится сразу после выбора, прямо в Storage: к отправке формы оно уже на месте. */
function VideoField({
  video,
  error,
  onPick,
}: {
  video: VideoState;
  error?: string;
  onPick: (file: File | undefined) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const shownError = error ?? (video.status === "error" ? VIDEO_ERROR_TEXT[video.code] : undefined);

  function reset() {
    if (inputRef.current) inputRef.current.value = "";
    onPick(undefined);
  }

  return (
    <div>
      <p className="text-[13px] text-[#1D1425]/70">{LABEL.video}</p>
      <input
        ref={inputRef}
        id="video"
        type="file"
        accept={VIDEO_ACCEPT}
        className="sr-only"
        onChange={(event) => onPick(event.target.files?.[0])}
        {...invalidProps(shownError, "video")}
      />
      {video.status === "uploading" || video.status === "done" ? (
        <div className="mt-2 rounded-[4px] border border-[#1D1425]/15 px-3 py-3">
          <div className="flex items-center gap-2">
            <Video size={18} aria-hidden className="shrink-0 text-[#1D1425]/70" />
            <span className="min-w-0 flex-1 truncate text-[15px]">{video.name}</span>
            <button type="button" onClick={reset} aria-label="Убрать видео" className="p-1 text-[#1D1425]/60">
              <X size={18} aria-hidden />
            </button>
          </div>
          {video.status === "uploading" ? (
            <div className="mt-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(video.share * 100)}>
              <div className="h-1.5 overflow-hidden rounded-full bg-[#1D1425]/10">
                <div className="h-full bg-[#925AF4] transition-[width]" style={{ width: `${Math.round(video.share * 100)}%` }} />
              </div>
              <p className="mt-1 text-[13px] text-[#1D1425]/70">Загружаем… {Math.round(video.share * 100)}%</p>
            </div>
          ) : (
            <p className="mt-1 text-[13px] text-[#1D1425]/70">Загружено</p>
          )}
        </div>
      ) : (
        <label
          htmlFor="video"
          className="mt-2 flex cursor-pointer items-center gap-2 rounded-[4px] border border-dashed border-[#1D1425]/30 px-3 py-3 text-[15px]"
        >
          <Video size={18} aria-hidden className="text-[#1D1425]/70" />
          Добавить видео, до {VIDEO_MAX_MB} МБ
        </label>
      )}
      {shownError && <ErrorText id="video-error">{shownError}</ErrorText>}
    </div>
  );
}

function FormError({ code }: { code: string }) {
  return (
    <p role="alert" className="mt-3 text-[15px] text-[#B3261E]">
      {FORM_ERROR_TEXT[code] ?? FORM_ERROR_TEXT.server_error}
    </p>
  );
}
