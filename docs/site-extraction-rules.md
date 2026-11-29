# File extraction rules

In **Import from site**, edit the profile and choose **Add extraction rule**. The existing File XPath is
copied into the first rule. Further rules let one profile handle different detail pages, such as videos and
images that open in a viewer. Save the profile before queueing or restarting an extraction.

Each rule has a **Result XPath** and a **Click before extraction** checkbox. With the checkbox off, extraction
runs directly. With it on, **Click XPath** selects the first HTML element to click once on that detail page.
The parser then waits for usable URLs from Result XPath. A missing click target skips that rule; it never
clicks an unrelated video. An activated rule without an original fails the detail page at its configured page
timeout, even if another rule has results. It does not substitute a preview.

The result selects the element itself, its URL attribute, or a text node. Elements are read in this order:
`href`, `src`, then a single CSS `background-image: url(...)`. Inline and computed CSS backgrounds are supported.
The parser does not search child elements implicitly. Gradients and multiple background layers are not file
addresses. Relative addresses resolve against the page's validated base URL.

## Example: video and image viewer

Video rule, **Click before extraction** off:

```xpath
//*[@id="main-content"]//figure//source[parent::video]
```

Image rule, **Click before extraction** on, **Click XPath**:

```xpath
//*[@id="main-content"]//figure//div[@role="button" and img]
```

Image rule, **Result XPath**:

```xpath
//div[@role="img" and contains(@style, "background-image")]
```

The last XPath deliberately searches the document: the viewer can be inserted outside the original figure.
For backgrounds defined in stylesheets, select the viewer by its stable attributes instead of testing `@style`.

## Compatibility and limits

Existing profiles without `fileRules` keep the previous behavior: an empty File XPath means gallery links
are files; a nonempty File XPath means they lead to detail pages. No migration or automatic rewrite is required.
When present, `fileRules` replaces File XPath for detail extraction. There are at most ten rules per profile;
each XPath is limited to 1,000 characters. Removing all rules returns to the File XPath form.

Clicks are normal DOM clicks, not a generic script editor. Sites that require trusted physical input or an
iframe/shadow-root selector need separate support. A rule opens only its first matching target, not every image
on a detail page. The profile's overall page timeout, cancellation, login session, popup restrictions and
navigation guards also apply during clicking and waiting. The normal import review and download queue follow
extraction as before. Existing extraction results retain their captured settings; use **Extract again** for
changed profile settings.
