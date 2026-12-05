# Third-party notices

`client.mermaid.js` is a lazy-loaded chunk that renders Mermaid diagrams. It bundles
third-party code; the original license comments are kept inside that file. This page
repeats the attribution required for redistribution.

## Bundled components

| Component | Version | License | Copyright |
| --- | --- | --- | --- |
| [Mermaid](https://github.com/mermaid-js/mermaid) | 11.12.0 | MIT | Copyright (c) 2014 - 2022 Knut Sveidqvist |
| [KaTeX](https://github.com/KaTeX/KaTeX) | bundled with the chunk | MIT | Copyright (c) 2013-2020 Khan Academy and other contributors |
| [DOMPurify](https://github.com/cure53/DOMPurify) | 3.2.6 | Apache-2.0 OR MPL-2.0 | Copyright (c) Cure53 and other contributors |
| [js-yaml](https://github.com/nodeca/js-yaml) | 4.1.0 | MIT | Copyright (c) 2011-2015 Vitaly Puzrin |
| [Lodash](https://lodash.com/) | bundled | MIT | Copyright OpenJS Foundation and other contributors |
| [Cytoscape.js](https://github.com/cytoscape/cytoscape.js) | bundled | MIT | Copyright (c) The Cytoscape Consortium |

The Mermaid bundle also contains smaller MIT-licensed pieces; their notices are part of
the `Bundled license information` block below.

## Bundled license information

The following block is copied verbatim from `client.mermaid.js`:

```text
dompurify/dist/purify.es.mjs:
  (*! @license DOMPurify 3.2.6 | (c) Cure53 and other contributors | Released under the Apache license 2.0 and Mozilla Public License 2.0 | github.com/cure53/DOMPurify/blob/3.2.6/LICENSE *)

js-yaml/dist/js-yaml.mjs:
  (*! js-yaml 4.1.0 https://github.com/nodeca/js-yaml @license MIT *)

lodash-es/lodash.js:
  (**
   * @license
   * Lodash (Custom Build) <https://lodash.com/>
   * Build: `lodash modularize exports="es" -o ./`
   * Copyright OpenJS Foundation and other contributors <https://openjsf.org/>
   * Released under MIT license <https://lodash.com/license>
   * Based on Underscore.js 1.8.3 <http://underscorejs.org/LICENSE>
   * Copyright Jeremy Ashkenas, DocumentCloud and Investigative Reporters & Editors
   *)

cytoscape/dist/cytoscape.esm.mjs:
  (*!
  Embeddable Minimum Strictly-Compliant Promises/A+ 1.1.1 Thenable
  Copyright (c) 2013-2014 Ralf S. Engelschall (http://engelschall.com)
  Licensed under The MIT License (http://opensource.org/licenses/MIT)
  *)
  (*!
  Event object based on jQuery events, MIT license

  https://jquery.org/license/
  https://tldrlegal.com/license/mit-license
  https://github.com/jquery/jquery/blob/master/src/event.js
  *)
  (*! Bezier curve function generator. Copyright Gaetan Renaudeau. MIT License: http://en.wikipedia.org/wiki/MIT_License *)
  (*! Runge-Kutta spring physics function generator. Adapted from Framer.js, copyright Koen Bok. MIT License: http://en.wikipedia.org/wiki/MIT_License *)
```

For the full DOMPurify license, see
<https://github.com/cure53/DOMPurify/blob/3.2.6/LICENSE>.

## MIT License

The MIT-licensed components listed above are distributed under the following terms:

```text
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
