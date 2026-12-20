# Roadmap

Build window: 17 Dec 2026 8 AM IST to 20 Dec midnight IST.
Shared brief: `docs/BUILD-PLAN.md`.

## Day 1 (Thu 17 Dec): brain and skeleton
- [x] Repository started; first commit after 08:00 IST
- [ ] API contract published (`packages/contracts`, `docs/API.md`)
- [ ] Agentic brain: intent and structured recipe state on every turn
- [ ] Brain evaluation suite passes, including the "naam zaruri nahi" and "Maggi" cases
- [ ] Realtime voice loop: streaming STT, turn taking, barge-in, streaming TTS
- [ ] Web app: design system, landing, auth, library, live session screen (mocked)

Exit: a spoken Hinglish conversation builds a correct recipe state, end to end, locally.

## Day 2 (Fri 18 Dec): camera, storage, book
- [ ] Camera requests and photo capture tied to steps
- [ ] DynamoDB, S3, Cognito wired; web app on the real backend
- [ ] Bilingual recipe book with photos; PDF download with correct Hindi shaping
- [ ] Deployed on AWS (web + realtime service)
- [x] Nutrition per serving as honest ranges (IFCT 2017 first, USDA fallback) on the review page, the book and the PDF
- [x] Nutrition on market cards and detail, health filters (high protein, light, low salt, high fibre), a context line on the cover and cook-along intro, and Svaad's lighter options at the step that uses the ingredient
- [x] Cook memory (Amazon Bedrock AgentCore Memory, app store locally): durable facts she said or showed, used to suggest instead of re-asking, listed and deletable on the profile page; her katori / chammach / glass measured on camera against a ₹10 coin, used in nutrition

- [x] Kitchen sense: deterministic checks (amounts for their kind and servings, units, times, food safety) become polite doubts asked at a quiet moment and listed on the review page, plus one model pass at session end; never changes an amount
- [x] Amazon Bedrock Guardrails in the stack (content filters, no medical advice, contact details masked in output), on live turns and marketplace publish (not deployed yet)

Exit: a real cooking session gives a downloadable book on a public link.

## Day 3 (Sat 19 Dec): marketplace and cook-along
- [ ] Publish (visibility, price), browse, recipe detail, cook profile, demo purchase, earnings
- [ ] Cook-along guide: steps, timers, doubts by voice or camera
- [ ] AI walkthrough for first-time users
- [x] Buyer feedback, grouped cook questions, owner review and quiet-moment follow-up
- [x] Fridge photo recognition, ingredient confirmation and community recipe matching
- [x] Fridge suggestions by craving (eight tastes) and meal time (from the clock, changeable), using hidden dish tags
- [x] Meal times configurable per device in Profile
- [x] Missing fridge ingredients to Swiggy Instamart: link Swiggy (OAuth), suggested packs, one-tap add to cart, in-app checkout and UPI (demo store until Swiggy allowlists Svaad)
- [ ] Someone new cooks from a book
- [ ] Demo video started

## Day 4 (Sun 20 Dec): submit
- [ ] Demo video under 3 minutes showing AWS in use, checked signed out
- [ ] README and writeup, including every AI tool used and third-party credits
- [ ] Form submitted by evening
