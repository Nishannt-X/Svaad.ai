# Svaad.ai design system

The kitchen archive takes its visual language from a family cookbook. Outfit dish names, engraved food illustrations and paper-colored surfaces carry through from discovery to the recipe. Recording starts from the kitchen; access to live recording depends on the configured service. The microphone and camera each require a deliberate action.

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

Choices inside a panel sit on open rows divided by hairlines, not in nested boxes. A short fixed set (meal times) uses a segmented control: a quiet track with the chosen option raised on the page color. A longer set (cravings) folds behind one row that shows the current choice and opens a grid of icon tiles. On/off assumptions are switches with a one-line note. This structure was informed by the Aetrix app's segmented controls and disclosure rows; the colors and type remain Svaad's. Primary actions have visible labels alongside icons. The listening state, camera request, transcript and quantity provenance each have a text equivalent. Focus has a high-contrast outline. Controls transition over 160 ms and artwork over 240 ms. Reduced-motion preferences disable both. Unlocked books use a continuous recipe sheet; locked previews retain paginated pages. Print rules expose the recipe in both languages.

## Assets and design decisions

The public header keeps a theme toggle beside the language control. On a section page the app header shows the Svaad mark (the page carries its own heading, and on desktop the side rail shows the mark instead). Nested screens (a recipe, a book, checkout) show a back chevron, its point on the page's left edge. Their title joins it only after the page's own heading has scrolled under the header, rising into place, and leaves again when the heading comes back; reduced motion keeps only the fade. The bottom tabs and side rail move between sections, so sections need no back control. Its right side holds two fixed circles: the language switch, showing अ or A for the language it switches to, and the cook's initial, which opens a menu with profile, dark mode and the walkthrough. Both remember the device preference. Dark mode switches the site canvas, navigation, cards, forms, and reading surfaces to charcoal tones. Light mode uses a plain near-white canvas and white cards. Byadgi mirch marks primary actions, haldi marks warm notes and timers, curry leaf marks green panels and actions, and brushed steel marks blue informational surfaces. Textures are confined to matching elements; long reading surfaces remain plain and print keeps the light palette.

The hero textures adapt [Byadgi chili powder](https://commons.wikimedia.org/wiki/File:Byadgi_chili_powder.jpg) by GI tagged products and [ground turmeric](https://commons.wikimedia.org/wiki/File:C%C3%BArcuma_(Curcuma_longa)_molida,_2020-06-23,_DD_16-24_FS.jpg) by Diego Delso, both [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The curry-leaf texture samples [Murraya koenigii leaves](https://commons.wikimedia.org/wiki/File:Murraya_koenigii_leaves_-_curry_leaves.jpg) by Sonja Pauen ([CC BY 2.0 DE](https://creativecommons.org/licenses/by/2.0/de/)) and adds drawn veins. The sources were cropped, recolored, and composited for use as UI surfaces.

The charcoal grain adapts [Wheat flour](https://commons.wikimedia.org/wiki/File:Wheat_flour.jpg) by Oliwier Brzezinski ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). Brushed steel is drawn from procedural grain.

The sample dish and kitchen frontispieces are OpenAI ImageGen artwork produced for this project, not photographs of the cooks' dishes. The sample cooks and their stories are fictional. The book uses captured pictures when available. Unphotographed user recipes retain a generic illustration.

Lucide supplies the interface icons under the ISC license. Buttons follow the shadcn/ui composable variant pattern, using class-variance-authority, clsx and tailwind-merge. The app uses Next.js, React, TypeScript and Tailwind CSS as specified in the build plan.

Hallmark and Unslop informed the editorial hierarchy and restrained copy. Hairline UI and Hairline Motion informed rules, focus indicators, spacing and motion. Hairline Charts was considered for earnings. The available figures are totals and individual receipts, so exact rupee amounts are displayed directly. The Astryx skill was evaluated. Its CLI was unavailable on PATH and a second component runtime would duplicate the selected stack. The 21st.dev Magic recipe-card search informed the evaluation; the finished cards are original. Magic checked the shared button. Homonid governed agent communication.
