import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Search } from "lucide-react";
import type { Entry } from "../../shared/model";
import { api } from "../api";
import { Empty, ErrorLine, Loading } from "../components/ui";
import {
  blankFilters,
  EntryList,
  FilterBar,
  filterQuery,
  type JournalContext,
  useEntries,
} from "./journal";

type FoundStudent = {
  id: string;
  name: string;
  number: string;
  classId: string;
  className: string;
};
export function SearchPage({
  base,
  ctx,
  q,
  onQuery,
  onEntry,
  onStudent,
}: {
  base: string;
  ctx?: JournalContext;
  q: string;
  onQuery: (q: string) => void;
  onEntry: (e: Entry) => void;
  onStudent: (s: FoundStudent) => void;
}) {
  const [filters, setFilters] = useState(blankFilters);
  const path = base + "/events";
  const enabled = !!q.trim() || Object.values(filters).some(Boolean);
  const entries = useEntries(path, { ...filters, q }, enabled);
  const matches = useQuery({
    queryKey: ["search-students", base, q],
    queryFn: ({ signal }) =>
      api<FoundStudent[]>(
        path + "/search-students?" + filterQuery({ q }),
        "GET",
        undefined,
        signal,
      ),
    enabled: !!q.trim(),
  });
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>搜索</h1>
          <p>当前工作空间</p>
        </div>
      </div>
      <label className="search-field in-page-search">
        <Search size={20} />
        <input
          autoFocus
          placeholder="姓名、学号、事件、标签或跟进内容"
          aria-label="全局搜索词"
          value={q}
          onChange={(e) => onQuery(e.target.value)}
        />
      </label>
      <FilterBar
        students={ctx?.students ?? []}
        tags={ctx?.tags ?? []}
        filters={filters}
        set={(key, value) => setFilters({ ...filters, [key]: value })}
        keyword={false}
      />
      {matches.isLoading || entries.isLoading ? (
        <Loading />
      ) : (
        <>
          <ErrorLine error={matches.error ?? entries.error} />
          {!!matches.data?.length && (
            <section className="search-results">
              <h2>学生</h2>
              {matches.data.map((row) => (
                <button
                  key={row.classId + row.id}
                  className="student-row"
                  onClick={() => onStudent(row)}
                >
                  <span className="avatar">{row.name.slice(-2)}</span>
                  <span className="student-info">
                    <strong>{row.name}</strong>
                    <small>
                      {row.number} · {row.className}
                    </small>
                  </span>
                  <ChevronRight size={17} />
                </button>
              ))}
            </section>
          )}
          {enabled ? (
            <>
              <div className="section-head">
                <h2>事件</h2>
              </div>
              <EntryList
                entries={
                  entries.data?.pages.flatMap((page) => page.entries) ?? []
                }
                onEntry={onEntry}
              />
              {entries.hasNextPage && (
                <button
                  className="button load-more"
                  onClick={() => void entries.fetchNextPage()}
                >
                  加载更多
                </button>
              )}
            </>
          ) : (
            <Empty icon={Search} title="输入关键词或选择筛选条件" />
          )}
        </>
      )}
    </main>
  );
}
