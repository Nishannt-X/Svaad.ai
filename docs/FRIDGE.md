# What can I make?

Open **What can I make?** from Kitchen or Market on a phone, or from the desktop sidebar. On `/fridge`, add ingredients by voice or type a comma-separated list. With a signed-in live account, you can also take up to three photos, review the thumbnails and tap **Identify ingredients**. The browser needs camera permission on localhost or HTTPS. The demo supports manual matching against the sample archive.

## Camera and privacy

- `POST /v1/fridge/scan` requires authentication. Send `{"images":["<base64 JPEG>"]}` with one to three images, each up to 2,800,000 base64 characters, without a data URI prefix. The service allows 12 scan requests per account per hour per running process.
- The browser submits frames to the service only when identification is requested. The service passes them to the configured Bedrock vision model in memory. This flow writes no photo to the recipe store, media store or browser storage. On a failed scan the browser retains the thumbnails in memory for a retry until cancellation.
- The result contains `items` with bilingual `name`, `amountHint`, `confidence`, food table `key` or null and `confirm`. A model confidence below 0.9 or a label without an exact food alias requires confirmation before the item counts. A user can remove any item. An empty detection prompts another shot.

## Matching

`POST /v1/fridge/recipes` accepts 1–80 ingredients, for example

```json
{"have":[{"name":{"en":"Tomato","hi":"टमाटर"},"key":"tomato"}],"staples":true,"healthierFirst":true}
```

Both switches default to true. Public results include paid listings with their price and a link to the preview. Signed-in requests also search purchased recipes and the user's own finished recipes. The app combines these results with local sample recipes and shows up to 30 matches. Each result includes the matched and required counts, missing ingredient names, nutrition summary, time and access level. Only recipe summaries reach the results screen.

- The matcher uses food table aliases and exact normalized names for unidentified foods. It ignores optional ingredients and counts required foods once. Explicit alternatives need one option. Recipes with no matching required food are omitted.
- By default, salt, sugar, water, cooking oils, turmeric, red chilli, cumin, coriander powder, garam masala, mustard seeds, black pepper and hing are assumed available. Uncheck this option if your pantry differs.
- Results group by missing items (zero, one or two, more). Within a group, each earned per-serving nutrition tag adds a point and each salt or saturated fat warning subtracts one. Turning off **Healthier first** skips this step. Recipes taking up to 30 minutes are then preferred, followed by ingredient coverage and stable tie breaks. [Nutrition sources](NUTRITION-DATA.md) apply to the quantities in each recipe.
- A match covers ingredient names. Verify the amounts and any uncertain identifications before cooking.
