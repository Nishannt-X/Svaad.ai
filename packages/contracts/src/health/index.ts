/**
 * Nutrition from the food table (IFCT 2017 first, USDA for the rest), shared
 * by the service and the browser (sample and demo books are computed in the
 * browser). Import as "@svaad/contracts/health" so the table stays out of
 * bundles that do not need it.
 */
export { FOODS, FOOD_SOURCE, byKey, matchByName, nameKey, words, type Food, type NutrientKey } from "./foods";
export { compoundLine, computeNutrition, gramsFor, healthTags, measureFromWords, measuresKey, nutritionOfLedger, summarize, swapsForStep, type Computed, type HomeMeasures } from "./nutrition";
