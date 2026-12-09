import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
  type ButtonHTMLAttributes,
} from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  X,
  CalendarDays,
  Check,
  CircleAlert,
  Sun,
  Sprout,
  Star,
  NotebookPen,
} from "lucide-react";
import { localDate, statuses, type Entry, type Tag } from "../../shared/model";
import { message } from "../api";

export const classIcons = {
  book: BookOpen,
  leaf: Sprout,
  star: Star,
  sun: Sun,
};
export function IconButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      title={label}
      aria-label={label}
      {...props}
    >
      {children}
    </button>
  );
}
export function Brand() {
  return (
    <span className="brand">
      <img src="/icon.svg" alt="" width="38" height="38" />
      <span>
        ClassJournal<small>班 级 日 志</small>
      </span>
    </span>
  );
}
export function Empty({
  title,
  detail,
  action,
  icon: Icon = NotebookPen,
}: {
  title: string;
  detail?: string;
  action?: ReactNode;
  icon?: typeof NotebookPen;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon size={27} strokeWidth={1.45} />
      </span>
      <h3>{title}</h3>
      {detail && <p>{detail}</p>}
      {action}
    </div>
  );
}
export function Loading() {
  return (
    <div aria-label="加载中" className="skeleton">
      <div />
      <div />
      <div />
    </div>
  );
}
export function ErrorLine({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="error">
      <CircleAlert size={16} />
      {typeof error === "string" ? error : message(error)}
    </p>
  ) : null;
}
export function Status({ value }: { value: Entry["status"] }) {
  return <span className={"status status-" + value}>{statuses[value]}</span>;
}
export function Chip({ tag }: { tag: Pick<Tag, "name" | "color"> }) {
  return (
    <span className="chip">
      <i style={{ background: tag.color }} />
      {tag.name}
    </span>
  );
}
export function Toast({
  text,
  onClose,
}: {
  text: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onClose, 2900);
    return () => clearTimeout(timer);
  }, [text, onClose]);
  return (
    <div className="toast" role="status">
      <Check size={17} />
      {text}
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      className={wide ? "modal wide" : "modal"}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-content">
        <div className="modal-head">
          <h2>{title}</h2>
          <IconButton label="关闭" onClick={onClose}>
            <X size={20} />
          </IconButton>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function useFormAction() {
  const [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (issue) {
      setError(issue);
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, run, setError };
}
export const toDate = (value: string) => new Date(value + "T12:00:00Z");
export const dateLabel = (
  value: string,
  options: Intl.DateTimeFormatOptions = { month: "long", day: "numeric" },
) =>
  new Intl.DateTimeFormat("zh-CN", { ...options, timeZone: "UTC" }).format(
    toDate(value),
  );
export function shiftDay(value: string, days: number) {
  const day = toDate(value);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}
export function shiftMonth(value: string, months: number) {
  const day = toDate(value.slice(0, 7) + "-01");
  day.setUTCMonth(day.getUTCMonth() + months);
  return day.toISOString().slice(0, 10);
}
export function CalendarGrid({
  month,
  day,
  zone,
  onDay,
  onMove,
  counts = {},
  week = false,
  compact = false,
}: {
  month: string;
  day: string;
  zone: string;
  onDay: (day: string) => void;
  onMove: (steps: number) => void;
  counts?: Record<string, number>;
  week?: boolean;
  compact?: boolean;
}) {
  const start = week ? day : month.slice(0, 7) + "-01";
  const first = shiftDay(start, -((toDate(start).getUTCDay() + 6) % 7));
  const size = week
    ? 7
    : Math.ceil(
        (((toDate(start).getUTCDay() + 6) % 7) +
          Number(shiftDay(shiftMonth(start, 1), -1).slice(8))) /
          7,
      ) * 7;
  const today = localDate(zone);
  return (
    <div className={compact ? "calendar-grid compact" : "calendar-grid"}>
      <div className="cal-head">
        <strong>{dateLabel(start, { year: "numeric", month: "long" })}</strong>
        <div>
          <IconButton
            label={week ? "上一周" : "上个月"}
            onClick={() => onMove(-1)}
          >
            <ChevronLeft size={15} />
          </IconButton>
          <IconButton
            label={week ? "下一周" : "下个月"}
            onClick={() => onMove(1)}
          >
            <ChevronRight size={15} />
          </IconButton>
        </div>
      </div>
      <div className="cal-grid">
        {["一", "二", "三", "四", "五", "六", "日"].map((item) => (
          <span className="weekday" key={item}>
            {item}
          </span>
        ))}
        {Array.from({ length: size }, (_, index) => {
          const value = shiftDay(first, index),
            count = counts[value] ?? 0;
          return (
            <button
              type="button"
              key={value}
              aria-label={
                dateLabel(value, {
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                }) + (count ? "，" + count + " 条事件" : "")
              }
              aria-pressed={value === day}
              className={
                (value === day ? " selected" : "") +
                (value === today ? " today" : "") +
                (value.slice(0, 7) !== start.slice(0, 7) ? " outside" : "")
              }
              onClick={() => onDay(value)}
            >
              <span>{Number(value.slice(8))}</span>
              {count > 0 && (compact ? <i /> : <small>{count} 条</small>)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
export function DateRange({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (key: "from" | "to", value: string) => void;
}) {
  return (
    <span className="date-range">
      <CalendarDays size={15} />
      <input
        aria-label="开始日期"
        type="date"
        value={from}
        max={to || undefined}
        onChange={(e) => onChange("from", e.target.value)}
      />
      <span>至</span>
      <input
        aria-label="结束日期"
        type="date"
        value={to}
        min={from || undefined}
        onChange={(e) => onChange("to", e.target.value)}
      />
    </span>
  );
}
export function submitValues(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}
