import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { CalendarDays, Users } from "lucide-react";
import {
  compareStudentNumbers,
  statuses,
  type Entry,
  type Student,
  type Tag,
} from "../../shared/model";
import {
  quickCommands,
  quickCompletionAt,
  referenceText,
  studentMatches,
  studentReference,
} from "../../shared/quick-entry";
import { Chip } from "../components/ui";

type Choice = { label: string; detail: string; text: string };

export function QuickEntry({
  value,
  onChange,
  students,
  tags,
  date,
  time,
  status,
  studentIds,
  tagIds,
}: {
  value: string;
  onChange: (value: string) => void;
  students: Student[];
  tags: Tag[];
  date: string;
  time: string;
  status: Entry["status"];
  studentIds: string[];
  tagIds: string[];
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const choiceId = useId();
  const helpId = useId();
  const openingCursor = useRef(value.length);
  const pendingCaret = useRef<number | null>(null);
  const [cursor, setCursor] = useState(value.length);
  const [item, setItem] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(
        openingCursor.current,
        openingCursor.current,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    input.current?.focus();
    input.current?.setSelectionRange(
      pendingCaret.current,
      pendingCaret.current,
    );
    pendingCaret.current = null;
  }, [value]);

  const token = dismissed ? null : quickCompletionAt(value, cursor);
  const choices: Choice[] = !token
    ? []
    : token.marker === "@"
      ? students
          .filter((student) => studentMatches(student, token.query))
          .sort(compareStudentNumbers)
          .slice(0, 8)
          .map((student) => ({
            label: student.name,
            detail: student.number,
            text: referenceText("@", studentReference(student, students)),
          }))
      : token.marker === "#"
        ? tags
            .filter(
              (tag) =>
                !tag.disabled &&
                tag.name.toLowerCase().includes(token.query.toLowerCase()),
            )
            .slice(0, 8)
            .map((tag) => ({
              label: "#" + tag.name,
              detail: tag.pinned ? "常用" : "",
              text: referenceText("#", tag.name),
            }))
        : quickCommands
            .filter((command) =>
              command.name.startsWith(token.query.toLowerCase()),
            )
            .map((command) => ({
              label: "/" + command.name,
              detail: command.label,
              text: "/" + command.name,
            }));

  const selected = Math.min(item, choices.length - 1);
  function pick(choice: Choice) {
    if (!token) return;
    const rest = value.slice(token.end);
    const space = /^\s/u.test(rest) ? "" : " ";
    const position = token.start + choice.text.length + 1;
    const next = value.slice(0, token.start) + choice.text + space + rest;
    if (next === value) {
      input.current?.focus();
      input.current?.setSelectionRange(position, position);
    } else {
      pendingCaret.current = position;
      onChange(next);
    }
    setCursor(position);
    setDismissed(true);
    setItem(0);
  }

  function keyboard(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      !choices.length ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        (selected + (event.key === "ArrowDown" ? 1 : -1) + choices.length) %
        choices.length;
      setItem(next);
      document
        .getElementById(choiceId + "-" + next)
        ?.scrollIntoView({ block: "nearest" });
    } else if (
      (event.key === "Enter" || event.key === "Tab") &&
      !event.shiftKey
    ) {
      event.preventDefault();
      pick(choices[selected]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(true);
    }
  }

  const chosenStudents = students
    .filter((student) => studentIds.includes(student.id))
    .sort(compareStudentNumbers);
  const chosenTags = tags.filter((tag) => tagIds.includes(tag.id));
  return (
    <div className="quick-entry">
      <label>
        文本内容
        <textarea
          ref={input}
          aria-describedby={helpId}
          aria-controls={choices.length ? choiceId : undefined}
          aria-activedescendant={
            selected >= 0 ? choiceId + "-" + selected : undefined
          }
          aria-autocomplete="list"
          placeholder="@张三@李四 /now #体育课请假 已联系家长"
          rows={4}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            setCursor(event.target.selectionStart);
            setItem(0);
            setDismissed(false);
          }}
          onSelect={(event) => {
            const position = event.currentTarget.selectionStart;
            if (position !== cursor) {
              setCursor(position);
              setItem(0);
              setDismissed(false);
            }
          }}
          onKeyDown={keyboard}
        />
      </label>
      {choices.length > 0 && (
        <div
          id={choiceId}
          role="listbox"
          aria-label="文本录入候选"
          className="quick-suggestions"
        >
          {choices.map((choice, index) => (
            <button
              key={choice.text}
              id={choiceId + "-" + index}
              type="button"
              tabIndex={-1}
              role="option"
              aria-selected={index === selected}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(choice)}
            >
              <strong>{choice.label}</strong>
              <small>{choice.detail}</small>
            </button>
          ))}
        </div>
      )}
      <p className="muted quick-help" id={helpId}>
        @ 学生（支持首字母） · # 标签 · / 指令。候选可用 ↑↓ 选择，Enter 或 Tab
        确认。
      </p>
      <div className="quick-summary">
        <span>
          <CalendarDays size={15} />
          {date}
          {time && " " + time}
        </span>
        <span>
          <Users size={15} />
          {chosenStudents.length
            ? chosenStudents.map((row) => row.name).join("、")
            : "班级事件"}
        </span>
        {chosenTags.map((tag) => (
          <Chip key={tag.id} tag={tag} />
        ))}
        {status !== "none" && <span>{statuses[status]}</span>}
      </div>
    </div>
  );
}
