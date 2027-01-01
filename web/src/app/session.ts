import { useQuery } from "@tanstack/react-query";
import { copy } from "../offline/copy";
import { ApiError, api, setCsrfToken, unwrap, type Me } from "../api/client";

/** The signed-in user, or null when the session is missing or expired. */
export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async (): Promise<Me | null> => {
      try {
        const me = await unwrap(api.GET("/api/v1/me"));
        setCsrfToken(me.csrf_token);
        await copy.setMe(me);
        return me;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: Infinity,
  });
}

/** Ends the session and erases the device: only the server can do the first, and the second waits for it. The caller then reloads the page. */
export async function signOut(csrfToken: string) {
  const response = await fetch("/auth/logout", {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-CSRF-Token": csrfToken },
  });
  if (!response.ok) throw new ApiError(response.status, null);
  setCsrfToken(null);
  await copy.clear();
}
