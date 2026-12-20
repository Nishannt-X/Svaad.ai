# What can I make?

Open **What can I make?** from Kitchen or Market on a phone, or from the desktop sidebar. On `/fridge`, add ingredients by voice or type a comma-separated list. With a signed-in live account, you can also take up to three photos, review the thumbnails and tap **Identify ingredients**. The browser needs camera permission on localhost or HTTPS. The demo supports manual matching against the sample archive.

## Camera and privacy

- `POST /v1/fridge/scan` requires authentication. Send `{"images":["<base64 JPEG>"]}` with one to three images, each up to 2,800,000 base64 characters, without a data URI prefix. The service allows 12 scan requests per account per hour per running process.
- The browser submits frames to the service only when identification is requested. The service passes them to the configured Bedrock vision model in memory. This flow writes no photo to the recipe store, media store or browser storage. On a failed scan the browser retains the thumbnails in memory for a retry until cancellation.
- The result contains `items` with bilingual `name`, `amountHint`, `confidence`, food table `key` or null and `confirm`. A model confidence below 0.9 or a label without an exact food alias requires confirmation before the item counts. A user can remove any item. An empty detection prompts another shot.

## Matching

`POST /v1/fridge/recipes` accepts 1–80 ingredients, for example

```json
{"have":[{"name":{"en":"Tomato","hi":"टमाटर"},"key":"tomato"}],"staples":true,"healthierFirst":true,"craving":"spicy","meal":"breakfast"}
```

Both switches default to true. `craving` and `meal` are optional and default to null. Public results include paid listings with their price and a link to the preview. Signed-in requests also search purchased recipes and the user's own finished recipes. The app combines these results with local sample recipes and shows up to 30 matches. Each result includes the matched and required counts, missing ingredient names, nutrition summary, time and access level. Only recipe summaries reach the results screen.

- The matcher uses food table aliases and exact normalized names for unidentified foods. It ignores optional ingredients and counts required foods once. Explicit alternatives need one option. Recipes with no matching required food are omitted.
- By default, salt, sugar, water, cooking oils, turmeric, red chilli, cumin, coriander powder, garam masala, mustard seeds, black pepper and hing are assumed available. Uncheck this option if your pantry differs.
- Results group by missing items (zero, one or two, more). Within a group, each earned per-serving nutrition tag adds a point and each salt or saturated fat warning subtracts one. Turning off **Healthier first** skips this step. Recipes taking up to 30 minutes are then preferred, followed by ingredient coverage and stable tie breaks. [Nutrition sources](NUTRITION-DATA.md) apply to the quantities in each recipe.
- A match covers ingredient names. Verify the amounts and any uncertain identifications before cooking.

## Cravings and meal time

The screen offers a craving (Spicy, Sweet, Savory, Tangy, Crunchy, Light, Rich & creamy, Cooling; one at a time, optional) and a meal (Breakfast, Lunch, Snack, Dinner). The meal starts from the device clock. By default breakfast runs 5–11, lunch 11–16, snack 16–19 and dinner 19–23, with snack again late at night. Under **Profile → Meal times** (`/me#meal-times`, also linked as **Meal times** beside the meal choice) anyone, signed in or not, can set when each meal starts. Late night can fall after midnight or be turned off, in which case dinner runs until breakfast. The times must be different and in order. They are saved on the device, like language and theme, and the service never needs them; invalid saved times fall back to the defaults. On the fridge screen the user can still pick another meal or none. Changing either after a search runs it again. In auto mode the clock is read again when a search starts.

On screen the meal is a four-part segmented control, the craving folds behind one row ("Craving something?" with the current choice) that opens a grid of marked tiles, and the staples and healthier-first options are switches. Tapping the selected meal again clears it; "Anything" clears the craving.

- Every recipe has hidden `dish.meals` and `dish.tastes` tags in its ledger. The scribe records them at the end of a session. When they are empty (sample recipes, older books), `dishTags` in `packages/contracts/src/cravings.ts` works them out from the category, dish name, ingredients and steps. Tags are never shown and never leave the service: each match carries only `fit`, every ledger sent to a browser (recipe responses and live updates) has both lists blanked, and a client edit keeps the stored tags. An explicitly empty list from the scribe clears the tags so inference takes over.
- `fit` is 2 for the craving plus 1 for the meal (3 both, 2 craving only, 1 meal only). A chosen craving outweighs the clock. Fit ranks before the coverage groups. The 30-result cap keeps at least a third of the places for other dishes, on the service and again after the browser merges in local samples, so the fallback section never disappears.
- A match with missing ingredients offers **Get N missing on Instamart**: see [INSTAMART.md](INSTAMART.md).
- The results show the highest-fit dishes under one heading ("Something spicy for breakfast", "Something sweet for you", "Picks for dinner"). Everything else sits in a collapsed **More dishes you can make** section, in the usual group order. When the craving matches nothing, a line says so. When nothing fits at all, the list looks as it did before.
