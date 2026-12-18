# Nutrition data

Svaad works out nutrition from each recipe's own raw ingredients and amounts.
A stored value for a finished dish is never used as the recipe's value:
every cook's quantities differ, so the count has to be hers.

## Sources, in order of preference

| Source | Used for | Why this one |
|---|---|---|
| IFCT 2017 (NIN, ICMR) | Every raw food it lists: about 540, including dals, millets, Indian vegetables, greens, fish, meat and spices | Analysed Indian foods, raw, with the fullest profile; the same tables INDB itself is built on |
| USDA FoodData Central, SR Legacy | Raw foods IFCT does not list (salt, sugar, butter, curd, cream, cheese, besan, oats, sabudana, makhana, olive oil, cooked rice); spoon, cup and piece weights for every food | Analysed single foods, public domain, with household portion weights IFCT does not have |
| INDB 2024 (Anuvaad) | Spice blends bought and used as ingredients: garam masala, rasam powder, sambar powder | Neither IFCT nor USDA lists them; before this a curry-powder stand-in was used |
| INDB 2024 (Anuvaad) | A cross-check of a whole recipe against the same dish's usual serving | Shown beside Svaad's count with a verdict (in line, richer, lighter); never added to it |

When the same food is in two sources, the more specific and more Indian one
wins: IFCT over USDA for raw foods, and USDA's measured cooked rice over
counting raw rice for "cooked rice".

## What INDB is, and what it is not used for

INDB holds 1,014 cooked recipes with values per 100 g and per serving. It has
no raw ingredients, so it does not overlap with IFCT; it sits a level above.
Its dish values are not used to count a recipe, for the reason at the top.

About one in six INDB entries are not believable and are filtered out when
`dishes.json` is built (`services/realtime/scripts/indb.ts`):

- energy that does not match the entry's own protein, carbohydrate and fat (39);
- a single serving over 1,000 kcal: a poori at 921 kcal is kept out by the next
  rule, a kofta curry at about 4,600 kcal by this one (108);
- more than 600 kcal per 100 g for a dish that is not a fat or a dry snack (18).

Some simple entries pass these checks but are still odd per 100 g (a boiled egg
is listed at 4.4 g protein per 100 g, because its serving weight includes
water); their per-serving values are sound, which is all the cross-check uses.
757 dishes remain.

## Matching an ingredient to a food

By name first (English, Hindi, and IFCT's regional names in Marathi, Gujarati,
Bengali, Punjabi, Urdu, Tamil, Telugu, Kannada and Malayalam), then the model
picks from the table for names the table cannot settle. The model only ever
picks a food; it never supplies a number. A name is left uncertain rather than
guessed when a word changes the food ("chawli leaves" is not the chawli bean,
"kuttu ka atta" is not wheat atta) or when one line names several foods without
the table knowing all of them. A line like "salt and sugar" is counted part by
part.
