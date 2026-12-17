# Svaad.ai design system

The kitchen archive takes its visual language from a family cookbook. Large serif dish names, engraved food illustrations and paper-colored pages carry through from discovery to the printed book. A cook can begin recording from the first screen. The microphone and camera each require a deliberate action.

When the realtime service is unconfigured, the session start screen offers a scripted Masala Maggi replay and a direct link to the Dal Tadka sample book. A fresh replay uses sample images and keeps both device sensors off. Continuing an existing demo draft can use browser speech recognition.

## Tokens

| Role | Value | Use |
| --- | --- | --- |
| Paper | `#f8eee4` | Page background |
| Page | `#fff9f2` | Forms and recipe leaves |
| Ink | `#4f0e08` | Text and navigation |
| Muted ink | `#634a40` | Secondary descriptions |
| Chilli | `#b43526` | Recording, primary actions and editorial accents |
| Deep red | `#790603` | Links and emphasis |
| Ochre | `#e5a659` | Warm accents |
| Sand | `#dfbc94` | Supporting surfaces |
| Olive | `#333e2b` | The voice studio and featured bookplate |
| Rule | `rgb(79 14 8 / 0.16)` | Dividers and paper edges |

Outfit sets English titles and Mukta sets controls and captions, with Tiro Devanagari and system fallbacks for Hindi. A single-column phone layout expands to paired studio or editorial panels on desktop. Recipe cards use filled surfaces, rounded corners and restrained elevation inspired by Material 3.

Primary actions have visible labels alongside icons. The listening state, camera request, transcript and quantity provenance each have a text equivalent. Focus has a high-contrast outline. Controls transition over 160 ms and artwork over 240 ms. Reduced-motion preferences disable both. A4 print rules expose the cover, ingredients and method together, with Hindi and English on the same pages.

## Assets and design decisions

The sample dish and kitchen frontispieces are OpenAI ImageGen artwork produced for this project, not photographs of the cooks' dishes. The sample cooks and their stories are fictional. The book uses captured pictures when available. Unphotographed user recipes retain a generic illustration.

Lucide supplies the interface icons under the ISC license. Buttons follow the shadcn/ui composable variant pattern, using class-variance-authority, clsx and tailwind-merge. The app uses Next.js, React, TypeScript and Tailwind CSS as specified in the build plan.

Hallmark and Unslop informed the editorial hierarchy and restrained copy. Hairline UI and Hairline Motion informed rules, focus indicators, spacing and motion. Hairline Charts was considered for earnings. The available figures are totals and individual receipts, so exact rupee amounts are displayed directly. The Astryx skill was evaluated. Its CLI was unavailable on PATH and a second component runtime would duplicate the selected stack. The 21st.dev Magic recipe-card search informed the evaluation; the finished cards are original. Magic checked the shared button. Homonid governed agent communication.
