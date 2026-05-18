import type {
  RegimeDatasetStats,
  RegimeLookupResult
} from "../../domain/entities/Regime.js";

export interface IRegimeProvider {
  getRegime(timestamp: Date): RegimeLookupResult;
  getStats(): RegimeDatasetStats;
}
