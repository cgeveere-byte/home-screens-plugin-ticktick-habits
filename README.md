# TickTick Habits — Home Screens plugin

Shows TickTick habits on a Home Screens display. Uses the same TickTick API token as the tasks plugin.

## Layouts

**Kanban** (default) groups habits into section cards, like the tasks plugin. Each habit is a small sub-card with a checkbox. Done habits stay in place, greyed out, with a check.

**Cards** is a large focus view. Pick a few habits with the section filter and they fill the module. Each card shows:

- Today's status: check in a box if complete, X if not completed, empty if unacknowledged
- A big mark: the emoji at the start of the habit name, or a Lucide icon
- The last 14 days, not including today, as two rows of seven
- Weekday letters (M T W R F S U) directly above those columns, shifting by one each day

Yesterday is the top-right box. Fourteen days ago is the bottom-left.

## Settings

- **Sections** — which habit sections to show. Comma is OR. Prefix `-` or `!` to exclude. Use `+` or `&` for AND. Partial match. Empty shows all.
  - `Morning Stack, Productivity` shows both
  - `-Personal` hides Personal
  - `Morning+Stack` requires both words
- **Show done / due / weekly** — kanban filters. Weekly covers "N times a week" habits that are not tied to a weekday.
- **Card colors** — one color per line, in card order. A blank line keeps that card's default. The color is an accent on the boxes, the top edge, and the icon. The check and X keep their own colors, and a light fill gets a dark check.
- **Card Lucide icons** — one Lucide name per line, in card order. A blank line keeps the emoji.

```
#121212

#222222
#666666
```

```
egg

smile
```

## Cache

Habit lists and check-ins are cached in localStorage, so a screen rotation or a short outage still shows the last good data.

## Install

```bash
npm install
npm run build
sudo cp manifest.json /opt/home-screens/current/data/plugins/ticktick-habits/
sudo cp dist/bundle.js /opt/home-screens/current/data/plugins/ticktick-habits/dist/bundle.js
```

The API token comes from TickTick web: Avatar → Settings → Account → API Token.
