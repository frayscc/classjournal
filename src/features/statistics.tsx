import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { type Classroom, localDate } from "../../shared/model";
import { api } from "../api";
import {
  Empty,
  ErrorLine,
  Loading,
  dateLabel,
  shiftDay,
  toDate,
} from "../components/ui";
import {
  blankFilters,
  FilterBar,
  filterQuery,
  type Filters,
  type JournalContext,
  type Statistics,
} from "./journal";
export default function StatisticsPage({
  ctx,
  classes,
}: {
  ctx: JournalContext;
  classes: Classroom[];
}) {
  const today = localDate(ctx.workspace.timezone);
  const [classId, setClass] = useState(ctx.classroom.id),
    [bucket, setBucket] = useState("week");
  const [filters, setFilters] = useState<Filters>({
    ...blankFilters,
    from: shiftDay(today, -29),
    to: today,
  });
  const roster = useQuery({
    queryKey: ["statistics-roster", ctx.base, classId],
    queryFn: () =>
      api<JournalContext["students"]>(
        ctx.base + "/classes/" + classId + "/students",
      ),
    enabled: !!classId && classId !== ctx.classroom.id,
  });
  const path = classId
    ? ctx.base + "/classes/" + classId + "/events/stats"
    : ctx.base + "/events/stats";
  const search = filterQuery(filters);
  const result = useQuery({
    queryKey: ["stats", path, search],
    queryFn: () => api<Statistics>(path + "?" + search),
  });
  const range = new Map<string, number>();
  for (const item of result.data?.trend ?? []) {
    const label =
      bucket === "month"
        ? item.date.slice(0, 7)
        : shiftDay(item.date, -((toDate(item.date).getUTCDay() + 6) % 7));
    range.set(label, (range.get(label) ?? 0) + item.count);
  }
  const trend = [...range].map(([label, count]) => ({
    label: bucket === "month" ? label : dateLabel(label),
    count,
  }));
  const summary = result.data?.summary;
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>统计</h1>
          <p>班级事件与跟进概况</p>
        </div>
        <select
          aria-label="统计班级"
          value={classId}
          onChange={(e) => {
            setClass(e.target.value);
            setFilters({ ...filters, student: "" });
          }}
        >
          <option value="">全部可访问班级</option>
          {classes.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </div>
      <FilterBar
        filters={filters}
        set={(key, value) => setFilters({ ...filters, [key]: value })}
        keyword={false}
        tags={ctx.tags}
        students={
          classId === ctx.classroom.id ? ctx.students : (roster.data ?? [])
        }
      />
      <ErrorLine error={result.error ?? roster.error} />
      {result.isLoading ? (
        <Loading />
      ) : (
        <>
          <div className="metric-strip">
            {[
              ["事件总数", summary?.total],
              ["涉及学生", summary?.students],
              ["学生关联次数", summary?.links],
              ["表扬事件", summary?.praise],
              ["待跟进", summary?.pending],
            ].map(([label, value]) => (
              <div key={label}>
                <strong>{value ?? "–"}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
          <div className="section-head">
            <h2>事件趋势</h2>
            <select
              aria-label="统计周期"
              value={bucket}
              onChange={(e) => setBucket(e.target.value)}
            >
              <option value="week">按周</option>
              <option value="month">按月</option>
            </select>
          </div>
          {trend.length ? (
            <div
              className="chart"
              role="img"
              aria-label={
                "事件趋势：" +
                trend
                  .map((row) => row.label + " " + row.count + " 条")
                  .join("、")
              }
            >
              <ResponsiveContainer width="100%" height={225}>
                <LineChart data={trend}>
                  <CartesianGrid vertical={false} stroke="var(--line)" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "var(--muted)", fontSize: 12 }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: "var(--muted)", fontSize: 12 }}
                  />
                  <Tooltip formatter={(value) => [value, "事件"]} />
                  <Line
                    name="事件"
                    dataKey="count"
                    stroke="var(--accent)"
                    strokeWidth={2.5}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <Empty title="所选日期暂无事件" />
          )}
          <div className="section-head">
            <h2>标签分布</h2>
          </div>
          {!!result.data?.tags.length && (
            <div
              className="chart"
              role="img"
              aria-label={
                "标签分布：" +
                result.data.tags
                  .map((row) => row.name + " " + row.count + " 条")
                  .join("、")
              }
            >
              <ResponsiveContainer
                width="100%"
                height={Math.max(120, 36 * result.data.tags.length)}
              >
                <BarChart data={result.data.tags} layout="vertical">
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fill: "var(--muted)" }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={105}
                    tick={{ fill: "var(--muted)", fontSize: 12 }}
                  />
                  <Tooltip formatter={(value) => [value, "事件"]} />
                  <Bar
                    name="事件"
                    dataKey="count"
                    fill="var(--accent)"
                    radius={[0, 4, 4, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      )}
    </main>
  );
}
