# ScriptCraft favicon verification

Verified December 4, 2026 on https://scriptcraft.dev after owner-approved publication.

## Files changed

- `public/favicon.ico`: replaced with the existing header's amber wand brand mark, containing 16×16, 32×32, and 48×48 images.
- `public/favicon.svg`: scalable version of the same existing mark, paths, colors, and badge proportions.
- `public/favicon-32x32.png`: 32×32 transparent PNG.
- `public/apple-touch-icon.png`: 180×180 opaque PNG; iOS supplies its corner mask.
- `src/routes/__root.tsx`: shared HTML head links for all four formats, brand-background theme color, and dark color-scheme metadata.
- `AGENTS.md` and `roadmap.md`: document icon placement and verification status.
- `FAVICON-VERIFICATION.md`: this report.

## Results

| Production path | HTTP | Content-Type |
| --- | --- | --- |
| `/favicon.ico` | 200 | `image/vnd.microsoft.icon` |
| `/favicon.svg` | 200 | `image/svg+xml` |
| `/favicon-32x32.png` | 200 | `image/png` |
| `/apple-touch-icon.png` | 200 | `image/png` |

- Production response bytes match each source file exactly.
- All four icons decode successfully in desktop and mobile Chromium; live SVG appearance visually checked.
- ICO provides legacy-browser fallback; PNG and SVG have explicit types/sizes; Apple touch link has the required 180×180 size. Native Safari, Firefox, and iOS were not directly tested.
- Server-rendered production HTML contains all four links and the theme color; URLs resolve at the production domain root.
- Existing titles and SEO meta entries were not edited; preview baseline metadata comparison passed, and the production server-rendered homepage title is unchanged.
- Automatic build checks report `build OK`; preview editing works and preview browser verification reported no runtime errors.

## Separate observation

The live homepage browser check encountered `Cannot set properties of undefined (setting 't')` and an empty rendered page title, despite correct server-rendered HTML. Direct live icon browser checks passed. This is a separate application-loading issue, not resolved or claimed fixed by this favicon-only update; overall production application health is not certified by these results. Existing security findings were not modified.