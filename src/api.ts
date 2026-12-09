import { createAuthClient } from "better-auth/react";
import { passkeyClient } from "@better-auth/passkey/client";
import { QueryClient } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api" + path, {
    method,
    signal,
    credentials: "same-origin",
    cache: "no-store",
    ...(data === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }),
  });
  const result = (await response.json()) as T & { error?: string };
  if (response.status === 401 && path !== "/profile")
    void query.invalidateQueries({ queryKey: ["profile"] });
  if (!response.ok)
    throw new ApiError(response.status, result.error ?? "请求未完成");
  return result;
}
export const auth = createAuthClient({ plugins: [passkeyClient()] });
export const query = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: false,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: true,
    },
  },
});
export type Profile = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  hasPassword: boolean;
  role: "admin" | "teacher";
  theme: "system" | "light" | "dark";
  fresh: boolean;
  sessionId: string;
};
export function message(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "操作未完成，请检查网络后重试";
}
export function refresh() {
  return query.invalidateQueries();
}
