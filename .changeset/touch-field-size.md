---
"@codelitdev/design-system": minor
---

Stop iOS from zooming into text fields.

`styles.css` now sets text fields, selects, textareas and `contenteditable="true"` elements to 16px on touch devices. Desktop sizes don't change. Apps that carry their own copy of this rule can remove it.
