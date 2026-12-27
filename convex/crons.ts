import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
// Does nothing until `prizes:configure` switches it on. Convex picks a quiet minute.
crons.hourly("refresh prizes", {}, internal.prizeIngest.hourly);
export default crons;
