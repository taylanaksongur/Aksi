# UX kontrol listesi (Aksi seçkisi)

Kaynak: nextlevelbuilder/ui-ux-pro-max-skill @ a45cc57, `data/ux-guidelines.csv` (MIT, (c) 2024 Next Level Builder).
Yalnız erişilebilirlik, dokunma, yazı, form, geri bildirim ve ekran uyumu satırları alındı. Önem: High > Medium > Low.

## Accessibility

- **Color Contrast** (High, All): Minimum 4.5:1 ratio for normal text. Yapma: Low contrast text.
- **Color Only** (High, All): Use icons/text in addition to color. Yapma: Red/green only for error/success.
- **Alt Text** (High, All): Descriptive alt text for meaningful images. Yapma: Empty or missing alt attributes.
- **Heading Hierarchy** (Medium, Web): Use sequential heading levels h1-h6. Yapma: Skip heading levels or misuse for styling.
- **ARIA Labels** (High, All): Add aria-label for icon-only buttons. Yapma: Icon buttons without labels.
- **Keyboard Navigation** (High, Web): Keep tab order aligned with visual order and test every action without a pointer. Yapma: Keyboard traps or illogical tab order.
- **Screen Reader** (Medium, All): Use semantic HTML and ARIA properly. Yapma: Div soup with no semantics.
- **Form Labels** (High, All): Use label with for attribute or wrap input. Yapma: Placeholder-only inputs.
- **Error Messages** (High, All): Use aria-live or role=alert for errors. Yapma: Visual-only error indication.
- **Skip Links** (Medium, Web): Provide skip to main content link. Yapma: No skip link on nav-heavy pages.
- **Motion Sensitivity** (High, All): Honor prefers-reduced-motion and present the final readable state without parallax or scroll-jacking. Yapma: Force scroll effects.
- **Focus Not Obscured (Minimum)** (High, Web): Offset sticky UI with scroll-padding and dismiss or move persistent overlays. Yapma: Let headers footers banners or chat widgets fully cover focus.
- **Focus Not Obscured (Enhanced)** (Medium, Web): Keep the entire focused component unobscured by author-created content. Yapma: Present this enhanced AAA criterion as an AA requirement or allow persistent UI to hide any part of focus.
- **Focus Appearance** (Medium, Web): Use an indicator at least as large as a 2 CSS px perimeter with 3:1 state contrast. Yapma: Present this enhanced AAA criterion as an AA requirement or use a thin low-contrast outline.
- **Dragging Movements** (High, All): Add buttons menus or tap-to-move controls and retain keyboard operation. Yapma: Make dragging the only way to reorder resize or select.
- **Target Size (Minimum)** (High, Web): Use at least 24 by 24 CSS px or verify spacing equivalent inline user-agent or essential exceptions. Yapma: Assume native 44pt or 48dp guidance defines web conformance.
- **Consistent Help** (Medium, All): Keep contact self-help and automated help in consistent locations. Yapma: Move help controls to different locations on each page.
- **Text Reflow and Spacing** (Critical, Web): Use fluid sizes content-driven height and unitless line height. Yapma: Clip text in fixed-width or fixed-height boxes.
- **Compact Control Semantics** (Critical, Web): Prefer a button and expose pressed or selected state that matches the visible label. Yapma: Use a clickable div or reveal the only action on hover.
- **Contextual Live Badge Updates** (High, Web): Use one appropriate atomic status message such as 3 items in cart. Yapma: Announce a bare number or make every badge a competing live region.
- **Modal Dialog Focus** (High, Web): Move focus into the dialog when it opens; keep Tab and Shift+Tab inside while it is open; close it with Escape; on close return focus to the control that opened it, or to the next logical element if that control is gone. Yapma: Leave focus on the page behind the dialog, let Tab reach background content, or reset focus to the top of the page after closing.

## Forms / Accessibility

- **Focusable Error Summary** (High, Web): Place it at the top of the form; move focus to its heading or container after failed submit; link each item to its invalid field; retain inline errors. Yapma: Replace inline errors with a visual-only summary or move focus on every blur.

## Security / Accessibility

- **Accessible Authentication (Minimum)** (Critical, All): Allow password managers and paste; offer passkeys OAuth or another non-cognitive method. Yapma: Block paste or require manual OTP transcription with no alternative.

## Touch

- **Touch Target Size** (High, Mobile): Use 44pt on iOS and 48dp on Android; for web use the separate WCAG Target Size rule. Yapma: Treat one unit or minimum as universal across platforms.
- **Touch Spacing** (Medium, Mobile): Minimum 8px gap between touch targets. Yapma: Tightly packed clickable elements.
- **Gesture Conflicts** (Medium, Mobile): Avoid horizontal swipe on main content. Yapma: Override system gestures.
- **Tap Delay** (Medium, Mobile): Use touch-action CSS or fastclick. Yapma: Default mobile tap handling.
- **Pull to Refresh** (Low, Mobile): Disable where not needed. Yapma: Enable by default everywhere.
- **Haptic Feedback** (Low, Mobile): Use for confirmations and important actions. Yapma: Overuse vibration feedback.

## Typography

- **Line Height** (Medium, All): Use 1.5-1.75 for body text. Yapma: Cramped or excessive line height.
- **Line Length** (Medium, Web): Limit to 65-75 characters per line. Yapma: Full-width text on large screens.
- **Font Size Scale** (Medium, All): Use consistent modular scale. Yapma: Random font sizes.
- **Font Loading** (Medium, Web): Reserve space with fallback font. Yapma: Layout shift when fonts load.
- **Contrast Readability** (High, All): Use darker text on light backgrounds. Yapma: Gray text on gray background.
- **Heading Clarity** (Medium, All): Clear size/weight difference. Yapma: Headings similar to body text.
- **Heading Line Balance** (Medium, Web): Bound the measure and test natural-wrap fallback across widths fonts and locales. Yapma: Promise an exact final line or insert blanket nonbreaking spaces or hardcoded br tags.

## Forms

- **Input Labels** (High, All): Always show label above or beside input. Yapma: Placeholder as only label.
- **Error Placement** (High, All): Show a specific error below the input and reference it with aria-describedby. Yapma: Show only a top-level error without identifying each invalid field.
- **Inline Validation** (Medium, All): Validate on blur for most fields. Yapma: Validate only on submit.
- **Input Types** (Medium, All): Use email tel number url etc. Yapma: Text input for everything.
- **Autofill Support** (Medium, Web): Use autocomplete attribute properly. Yapma: Block or ignore autofill.
- **Required Indicators** (Medium, All): Use asterisk or (required) text. Yapma: No indication of required fields.
- **Password Visibility** (Medium, All): Toggle to show/hide password. Yapma: No visibility toggle.
- **Submit Feedback** (High, All): Show loading then success/error state. Yapma: No feedback after submit.
- **Input Affordance** (Medium, All): Use distinct input styling. Yapma: Inputs that look like plain text.
- **Mobile Keyboards** (Medium, Mobile): Use inputmode attribute. Yapma: Default keyboard for all inputs.
- **Redundant Entry** (Medium, All): Auto-populate prior values or let users select previously entered information. Yapma: Ask users to retype the same address or account data without necessity.
- **IME Composition Enter** (High, Web): Cancel the default action of handled Enter before guarding isComposing or legacy keyCode 229; preserve Shift+Enter and modifier policy; ignore repeats; retain a submit button for virtual keyboards. Yapma: Send or clear text on every Enter keydown or submit from compositionend.
- **Clear Errors After Correction** (High, All): Once a field shows an error re-check it on input (at the latest on blur) and remove the message, error styling and aria-invalid the moment it passes; re-check dependent fields such as a password confirmation; on resubmit revalidate every field and drop stale error summary items. Yapma: Leave a corrected error on screen until the next submit or until focus leaves the field.
- **Premature Validation** (Medium, All): Validate a field after the user has entered something and leaves it; report empty required fields on submit; keep as-you-type feedback for rules people need while typing such as password requirements or character limits. Yapma: Validate on focus, on the first keystrokes of a new entry, or when an untouched empty field loses focus.
- **Preserve Input After Failed Submit** (High, All): Show the form again with every value as the user entered it, both passing and failing (secret fields such as passwords may be left empty); mark only the fields that need changes. Yapma: Call form.reset(), clear the failing fields, or reload an empty form after a validation or server error.
- **Submit Button Not Pre-Disabled** (Medium, All): Keep submit enabled and validate on click so the errors show what to fix; disable it only while the request is in flight, with a spinner, and send an idempotency key so a double click creates one record. Yapma: Disable submit until every field passes, or leave it clickable with no in-flight guard.
- **Unsaved Changes Warning** (High, All): Track a dirty state; while it is set ask before leaving through a router guard, beforeunload for tab close, or the dialog close handler, with clear choices such as Discard changes and Keep editing; skip the prompt when nothing changed or after a successful save. Yapma: Drop edits without warning, or prompt on every navigation even when nothing changed.
- **Forgiving Input Formats** (Medium, All): Normalize before validating: trim leading and trailing whitespace, ignore spaces, hyphens and brackets in numbers and codes, and accept names with accents, hyphens and apostrophes; reject only values that are wrong or ambiguous. Yapma: Restrict names to A-Z, reject a phone number typed with spaces, or fail a pasted value because of a trailing space.
- **Never Block Paste** (Medium, All): Allow paste in every input and textarea, including password, email confirmation and verification code fields; validate the pasted value instead. Yapma: Cancel paste or drop events to force manual typing.

## Feedback

- **Loading Indicators** (High, All): Follow platform and component guidance; preserve layout focus and accessible busy status. Yapma: Apply one timing threshold to every operation or leave long waits unexplained.
- **Empty States** (Medium, All): Show helpful message and action. Yapma: Blank empty screens.
- **Error Recovery** (Medium, All): Provide clear next steps. Yapma: Error without recovery path.
- **Progress Indicators** (Medium, All): Step indicators or progress bar. Yapma: No indication of progress.
- **Toast Notifications** (Medium, All): Auto-dismiss after 3-5 seconds. Yapma: Toasts that never disappear.
- **Confirmation Messages** (Medium, All): Brief success message. Yapma: Silent success.
- **Persistent Error Messages** (High, All): Keep each error visible until its cause is resolved or the user dismisses it; show form and action errors inline or in a dismissible alert; auto-dismiss only non-critical confirmations that can also be found elsewhere. Yapma: Report a failed save, payment or validation only in a toast that closes after a few seconds.
- **Actionable Error Messages** (Medium, All): State what went wrong and how to fix it; reuse the wording of the field label and give the expected format; use the same text inline and in the error summary. Yapma: Show raw error codes, stack traces or server messages, blame the user, or use vague text such as 'Invalid' or 'This field is required'.

## Responsive

- **Mobile First** (Medium, Web): Start with mobile styles then add breakpoints. Yapma: Desktop-first causing mobile issues.
- **Breakpoint Testing** (Medium, Web): Test at 320 375 414 768 1024 1440. Yapma: Only test on your device.
- **Touch Friendly** (High, Web): Increase touch targets on mobile. Yapma: Same tiny buttons on mobile.
- **Readable Font Size** (High, All): Minimum 16px body text on mobile. Yapma: Tiny text on mobile.
- **Viewport Meta** (High, Web): Use width=device-width initial-scale=1. Yapma: Missing or incorrect viewport.
- **Horizontal Scroll** (High, Web): Ensure content fits viewport width. Yapma: Content wider than viewport.
- **Image Scaling** (Medium, Web): Use max-width: 100% on images. Yapma: Fixed width images overflow.
- **Table Handling** (Medium, Web): Use horizontal scroll or card layout. Yapma: Wide tables breaking layout.
