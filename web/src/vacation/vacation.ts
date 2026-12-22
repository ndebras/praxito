import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../api/client";
import type { components } from "../api/schema";
import { shortDay } from "../tasks/format";
import { taskKeys } from "../tasks/useTasks";

export type Return = NonNullable<components["schemas"]["VacationOut"]["back"]>;
type Planned = NonNullable<components["schemas"]["VacationOut"]["current"]>;

/** Under "tasks": the tasks to reschedule on return follow every change. */
export const useVacation = () =>
  useQuery({
    queryKey: ["tasks", "vacation"],
    queryFn: () => unwrap(api.GET("/api/v1/vacation")),
    // Changes to tasks wait for the queries of "tasks": this one must not hold them up.
    retry: false,
  });

/** Back today, or the planned vacation is dropped. Everything that shows tasks follows. */
export function useStopVacation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.DELETE("/api/v1/vacation")),
    onSettled: () => client.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

/** "On vacation until Sun 3 Jan" */
export function vacationLabel({ start, end, active }: Planned): string {
  if (active) return end ? `On vacation until ${shortDay(end)}` : "On vacation";
  return end ? `Vacation planned from ${shortDay(start)} to ${shortDay(end)}` : `Vacation planned from ${shortDay(start)}`;
}
