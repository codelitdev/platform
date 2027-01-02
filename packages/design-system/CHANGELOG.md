# @codelitdev/design-system

## 0.25.0

No changes in this release.

## 0.24.0

No changes in this release.

## 0.23.0

### Minor Changes

- b50bc5c: Stop iOS from zooming into text fields.
  
  `styles.css` now sets text fields, selects, textareas and `contenteditable="true"` elements to 16px on touch devices. Desktop sizes don't change. Apps that carry their own copy of this rule can remove it.

## 0.22.0

No changes in this release.

## 0.21.0

No changes in this release.

## 0.20.0

No changes in this release.

## 0.19.0

No changes in this release.

## 0.18.0

### Minor Changes

- 2678288: `Loader` takes an optional `label` for its screen-reader name, so apps that are not in English can translate "Loading".

## 0.17.0

No changes in this release.

## 0.16.0

### Minor Changes

- ecfe867: New registry items for product onboarding: `onboarding-shell` (top bar with step indicator, form pane with button footer, live-preview pane), `onboarding-ui` (step building blocks such as `StepHeader`, `FieldBlock`, `Note`, `Tile` and `ProgressList`) and `onboarding-resume-dialog`. Extracted from CourseLit's setup wizard and switched to design-system tokens.

## 0.15.0

### Patch Changes

- e40786b: Registry `dialog`: `DialogHeader` now leaves 20px before the dialog body, matching the design spec. Previously the body sat flush under the description.

## 0.14.1

No changes in this release.

## 0.14.0

### Minor Changes

- 3a2a0bf: Make the shadcn registry installable with the CLI and pin it to releases.
  
  - Every registry component now installs into `<ui alias>/codelit/` (for example `components/ui/codelit/button.tsx`), so it no longer overwrites a stock shadcn component. Requires shadcn CLI 4.21.0 or later.
  - The built registry (`public/r`) ships in the npm package. Point `components.json` at `https://cdn.jsdelivr.net/npm/@codelitdev/design-system@<version>/public/r/{name}.json` with the same version as your npm dependency.
  - The registry JSON is rebuilt from the current component sources.

## 0.13.0

No changes in this release.

## 0.12.0

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.2

No changes in this release.

## 0.8.1

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.2

No changes in this release.

## 0.4.1

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.0

### Patch Changes

- Publish the existing Design System package as a stable release.
