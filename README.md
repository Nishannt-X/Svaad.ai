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

Nutrition estimates use the **Indian Food Composition Tables 2017**: Longvah T.,
Ananthan R., Bhaskarachary K., Venkaiah K., National Institute of Nutrition (ICMR),
Hyderabad. They are read from the open
[ifct2017 dataset](https://github.com/ifct2017/compositions) by Subhajit Sahu (MIT).
Foods that IFCT does not list (salt, sugar, butter, curd and a few others) and all
spoon, cup and piece weights come from
[USDA FoodData Central](https://fdc.nal.usda.gov/), SR Legacy (public domain, CC0).
`services/realtime/scripts/build-nutrition.ts` builds the table from both sources.
The numbers are general information, not medical advice.
