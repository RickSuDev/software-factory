// #1185: a red main's bug item whose body is still the one the factory filed passes readiness without the judge.
import { FILED_AS_IS_LINE } from "../../scheduler/main-break.ts";

export const line = (): string => FILED_AS_IS_LINE;
