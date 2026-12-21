import { api, unwrap } from "../api/client";

/** The appointments of the external agenda over `days` days (PLA-09). */
export const fetchAppointments = (start: string, days: number) => unwrap(api.GET("/api/v1/appointments", { params: { query: { start, days } } }));
