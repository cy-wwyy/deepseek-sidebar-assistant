# Third-Party Notices

## deepseek-ai/chat-demo

- Repository: <https://github.com/deepseek-ai/chat-demo>
- License: MIT
- Copyright (c) 2026 DeepSeek

The UI style, design tokens, and interaction patterns in this project are adapted from the official DeepSeek chat-demo. The original project is an example client for the DeepSeek API; this project is an independent browser extension and is not an official DeepSeek product.

```text
MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Runtime dependencies

This project uses open-source packages including React, Zustand, idb, react-markdown, remark-gfm, WXT, and others. Their licenses are distributed with the packages in `node_modules` and should be included in release distributions as required.

## Project artwork

- Files: `public/icon/128.png`、`public/icon/48.png`、`public/icon/32.png`、`public/icon/16.png`、`public/icon/float.png`
- `float.png` is a tightly cropped copy of the project's `icon/128.png` asset (transparent padding removed), created for the page floating button.
- The four base PNGs (16/32/48/128) were written when the project was first scaffolded (file timestamp 2026-12-31 15:33:49, all four generated together). No SVG design source or generation script was retained in the repository, so the exact creation tool/path cannot be verified from the current workspace.
- Hash checks against the reference packages in this workspace (the Qwen extension, the browser-homepage extension, and the translation extension) found no identical image files. The icon is a generic blue rounded square with a white speech bubble and sparkles; it is not the Qwen ribbon logo or the DeepSeek whale logo. This does not by itself prove authorship — before formal or commercial distribution, regenerate the icon from a retained original SVG together with a design record, or replace it with a commissioned original mark.
- The floating-button interaction (48px hit area, 40px logo, right-edge positioning, click to open) is inspired by publicly observable behavior of the Qwen browser extension, but no Qwen icons, code, or other assets are included.

## Feather Icons

- Repository: <https://github.com/feathericons/feather>
- License: MIT
- Copyright (c) 2013-present Cole Bemis

The settings gear icon in `src/components/icons.tsx` is adapted from the Feather Icons "settings" icon.

```text
MIT License

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
