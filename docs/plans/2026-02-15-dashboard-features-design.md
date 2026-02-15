# Claude Dashboard Features Design

**Date:** 2026-02-15
**Status:** Approved

## Overview

Two features for the Claude Dashboard Electron app:
1. **Mic Configuration** — device selection with primary/fallback
2. **Flexible Layout** — drag-to-span tiles across rows and columns

---

## Feature 1: Mic Configuration

### Requirements
- Select primary microphone (default: podcast mic)
- Select fallback microphone (default: Mac internal mic)
- Persist preferences across sessions
- Auto-switch to fallback when primary unavailable

### UI
- Settings gear icon in toolbar (next to existing mic button)
- Opens dropdown/modal with:
  - **Primary Mic:** dropdown of audio input devices
  - **Fallback Mic:** dropdown of audio input devices
  - Auto-saves on change

### Behavior
1. On voice activation, attempt primary mic first
2. If primary unavailable (unplugged/error), switch to fallback
3. Show toast notification: "Using fallback mic" when fallback activates
4. Settings persisted to `localStorage` keyed by device ID

### Technical
- Use `navigator.mediaDevices.enumerateDevices()` to list input devices
- Filter for `kind === 'audioinput'`
- Match saved device IDs on load; fall back to system default if not found
- Request mic permission on first settings open if not already granted

---

## Feature 2: Flexible Layout (Grid Span)

### Requirements
- Tiles can span multiple rows and/or columns
- Drag tile edges to expand/contract spans
- Gaps allowed (shown as empty placeholder cells)
- Layout persisted across sessions

### Data Model
Each tile gains:
```js
{
  rowSpan: 1,  // default
  colSpan: 1,  // default
  gridRow: 1,  // assigned position
  gridCol: 1,  // assigned position
}
```

### UI — Drag to Span
- Hovering near tile's **right edge** shows horizontal resize cursor
- Drag right → increase `colSpan`, drag left → decrease
- Hovering near tile's **bottom edge** shows vertical resize cursor
- Drag down → increase `rowSpan`, drag up → decrease
- Visual guides show target span area while dragging

### Grid Management
- CSS Grid with explicit `grid-row` and `grid-column` per tile
- Grid dimensions auto-calculated from tile positions + spans
- Overlapping tiles: when a tile expands into occupied space, the occupying tile shifts to next available slot
- Empty cells rendered as subtle placeholder (can be drop targets for new tiles or reordering)

### Gap Handling
- Gaps allowed — no blocking of span actions
- Empty cells styled with subtle border/background to indicate available space
- New tiles can be created in empty cells (optional: click empty cell to spawn)

### Persistence
- Save to `localStorage`:
  - Tile order
  - Each tile's `rowSpan`, `colSpan`, `gridRow`, `gridCol`
- Restore layout on page load

---

## Out of Scope
- Tile templates/presets (may add later)
- Language selection for voice (stays en-US for now)
- Cross-session sync (localStorage only, no cloud)

---

## Next Steps
1. Implement mic configuration (settings UI, device enumeration, persistence)
2. Implement grid span system (data model, drag handlers, CSS grid updates)
3. Add empty cell placeholders
4. Add layout persistence
