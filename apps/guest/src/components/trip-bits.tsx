import { useI18n } from "../lib/i18n";
import { TRIP_TONE } from "../lib/guest";
import type { TripState } from "../lib/types";
import { Chip } from "./ui";

export function TripChip({ state }: { state: TripState }) {
  const { t } = useI18n();
  return <Chip tone={TRIP_TONE[state]} label={t(`state.${state}`)} />;
}
