# Svaad.ai

Dadi's recipes, in her own words.

Svaad.ai is a voice-first cooking companion. A home cook talks in Hindi, Hinglish or
English while she cooks; Svaad listens, asks only what is missing, asks to see things
on camera, and turns the session into a bilingual recipe book she can keep, share or
sell. Buyers cook along with a voice guide that teaches her exact method.

Built for the WeMakeDevs x AWS WinterHacks (17–20 Dec 2026). Work in progress.

- Plan and ownership: [`docs/BUILD-PLAN.md`](docs/BUILD-PLAN.md)
- Roadmap: [`ROADMAP.md`](ROADMAP.md)

## Data and credits

Nutrition is always worked out from a recipe's own raw ingredients and their
amounts, never taken from a stored dish value: every cook's quantities differ.

- **Indian Food Composition Tables 2017** (Longvah T., Ananthan R.,
  Bhaskarachary K., Venkaiah K., National Institute of Nutrition, ICMR,
  Hyderabad): the main source, for about 540 raw foods. Read from the open
  [ifct2017 dataset](https://github.com/ifct2017/compositions) by Subhajit Sahu (MIT).
- **USDA FoodData Central**, SR Legacy (public domain, CC0): foods IFCT does not
  list (salt, sugar, butter, curd, sabudana and a few others) and spoon, cup and
  piece weights.
- **Indian Nutrient Databank (INDB)**, Anuvaad Solutions (Vijayakumar A., Dubasi
  H.B., Awasthi A., Jaacks L.M., *Current Developments in Nutrition*, 2024): the
  composition of spice blends (garam masala, rasam and sambar powder), and a
  cross-check of a recipe against the same dish's usual serving. Dish values are
  shown beside Svaad's count, never mixed into it. Entries whose numbers are not
  believable (a poori at 921 kcal a serving) are left out; see
  `docs/NUTRITION-DATA.md`.

- **Swiggy Instamart** (Swiggy Builders Club MCP server, `mcp.swiggy.com/im`):
  ordering a recipe's missing ingredients. Svaad uses Swiggy's documented tools
  and OAuth flow; the demo store's products and prices are made up. See
  `docs/INSTAMART.md`.

`services/realtime/scripts/build-nutrition.ts` and `build-indb.ts` build the
tables from these sources. The numbers are general information, not medical
advice.
